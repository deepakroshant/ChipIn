import Supabase
import PostgREST
import Foundation

struct NewExpenseItem {
    let name: String
    let price: Decimal
    let taxPortion: Decimal
    let assignedTo: UUID
}

struct ExpenseService {
    private let currencyService = CurrencyService()

    /// `groupId` nil = split with friends only (no group ledger).
    @discardableResult
    func createExpense(
        groupId: UUID?,
        paidBy: UUID,
        title: String,
        amount: Decimal,
        currency: String,
        category: String,
        splitType: SplitType,
        splits: [(userId: UUID, amount: Decimal)],
        isRecurring: Bool,
        recurrenceInterval: String?,
        items: [NewExpenseItem] = []
    ) async throws -> Expense {
        let cadAmount = try await currencyService.convert(amount: amount, from: currency)
        let sessionUserId = try await supabase.auth.session.user.id

        // One call, one transaction: the server validates and saves expense + splits + items
        // (migration 020 `create_expense`). Amounts go as strings to avoid Double rounding.
        nonisolated struct Params: Encodable, Sendable {
            nonisolated struct Split: Encodable, Sendable { let user_id: UUID; let amount: String }
            nonisolated struct Item: Encodable, Sendable { let name: String; let price: String; let tax_portion: String; let assigned_to: UUID }
            let p_title: String
            let p_amount: String
            let p_paid_by: UUID
            let p_splits: [Split]
            let p_group_id: UUID?
            let p_currency: String
            let p_cad_amount: String
            let p_category: String
            let p_split_type: String
            let p_items: [Item]
            let p_is_recurring: Bool
            let p_recurrence_interval: String?
        }
        let expense: Expense = try await supabase
            .rpc("create_expense", params: Params(
                p_title: title,
                p_amount: "\(amount)",
                p_paid_by: paidBy,
                p_splits: splits.map { .init(user_id: $0.userId, amount: "\($0.amount)") },
                p_group_id: groupId,
                p_currency: currency,
                p_cad_amount: "\(cadAmount)",
                p_category: category,
                p_split_type: splitType.rawValue,
                p_items: items.map { .init(name: $0.name, price: "\($0.price)", tax_portion: "\($0.taxPortion)", assigned_to: $0.assignedTo) },
                p_is_recurring: isRecurring,
                p_recurrence_interval: recurrenceInterval
            ))
            .execute()
            .value

        await Self.notifyParticipantsOfNewExpense(expense: expense, createdBy: sessionUserId)
        return expense
    }

    /// Tells the `send-push` Edge Function to notify split participants (APNs). Fire-and-forget.
    private static func notifyParticipantsOfNewExpense(expense: Expense, createdBy: UUID) async {
        struct PushPayload: Encodable {
            let table: String
            let record: Record
            struct Record: Encodable {
                let id: String
                let paid_by: String
                let created_by: String
                let title: String
                let total_amount: String
                let currency: String
            }
        }
        let payload = PushPayload(
            table: "expenses",
            record: .init(
                id: expense.id.uuidString,
                paid_by: expense.paidBy.uuidString,
                created_by: createdBy.uuidString,
                title: expense.title,
                total_amount: "\(expense.totalAmount)",
                currency: expense.currency
            )
        )
        do {
            _ = try await supabase.functions.invoke("send-push", options: .init(body: payload))
        } catch {
            #if DEBUG
            print("ChipIn send-push failed:", error)
            #endif
        }
    }

    func updateExpense(id: UUID, title: String, amount: Decimal, currency: String, category: String) async throws {
        struct Update: Encodable {
            let title: String
            let total_amount: String
            let currency: String
            let category: String
        }
        try await supabase
            .from("expenses")
            .update(Update(title: title, total_amount: "\(amount)", currency: currency, category: category))
            .eq("id", value: id.uuidString)
            .execute()
    }

    func deleteExpense(id: UUID) async throws {
        try await supabase
            .from("expenses")
            .delete()
            .eq("id", value: id.uuidString)
            .execute()
    }

    /// Convert assigned receipt items into per-user splits.
    /// Unassigned items are spread evenly across all participants.
    func calculateItemSplits(receipt: ParsedReceipt, participantIds: [UUID]) -> [(userId: UUID, amount: Decimal)] {
        guard !participantIds.isEmpty else { return [] }
        var totals: [UUID: Decimal] = Dictionary(uniqueKeysWithValues: participantIds.map { ($0, Decimal(0)) })
        var unassignedTotal: Decimal = 0
        for item in receipt.items {
            let full = item.price + item.taxPortion
            if let owner = item.assignedTo, totals[owner] != nil {
                totals[owner]! += full
            } else {
                unassignedTotal += full
            }
        }
        if unassignedTotal > 0 {
            let share = unassignedTotal / Decimal(participantIds.count)
            for id in participantIds { totals[id]! += share }
        }
        return participantIds.map { id in (userId: id, amount: totals[id] ?? 0) }
    }

    func calculateEqualSplits(amount: Decimal, userIds: [UUID]) -> [(userId: UUID, amount: Decimal)] {
        guard !userIds.isEmpty else { return [] }
        let count = Decimal(userIds.count)
        var share = amount / count
        var rounded = Decimal()
        NSDecimalRound(&rounded, &share, 2, .bankers)
        let remainder = amount - rounded * count
        return userIds.enumerated().map { idx, userId in
            (userId, idx == 0 ? rounded + remainder : rounded)
        }
    }
}
