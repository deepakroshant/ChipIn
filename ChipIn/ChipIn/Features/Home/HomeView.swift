import SwiftUI
import Supabase

struct HomeView: View {
    @Binding var showAddExpense: Bool

    @Environment(AuthManager.self) var auth
    @AppStorage("hideBalances") private var hideBalances = false
    @AppStorage("accentColor") private var accentColorHex = "#1ED760"
    @State private var vm = HomeViewModel()
    @State private var recentExpenses: [Expense] = []
    @State private var showProfile = false
    @State private var showRequestFriends = false
    @State private var personSheet: PersonBalance? = nil
    @State private var debouncedRefreshTask: Task<Void, Never>?

    private var accent: Color { Color(hex: accentColorHex) }

    var body: some View {
        NavigationStack {
            ZStack(alignment: .top) {
                ChipInTheme.background.ignoresSafeArea()

                // Ambient glow bloom
                Circle()
                    .fill(accent.opacity(0.12))
                    .frame(width: 260, height: 260)
                    .blur(radius: 80)
                    .offset(x: 80, y: -80)
                    .allowsHitTesting(false)

                ScrollView {
                    VStack(spacing: 18) {
                        // Header
                        homeHeader
                            .padding(.horizontal)
                            .padding(.top, 4)

                        // Balance hero
                        BalanceHeroCard(
                            balance: NSDecimalNumber(decimal: vm.overallNet).doubleValue,
                            onSplit: { showAddExpense = true },
                            onRequest: { showRequestFriends = true },
                            accent: accent,
                            hideBalance: hideBalances
                        )
                        .padding(.horizontal)

                        // People rail
                        if !vm.personBalances.isEmpty {
                            PeopleRailView(
                                balances: vm.personBalances,
                                onSelect: { pb in personSheet = pb },
                                onAddFriend: { showRequestFriends = true },
                                accent: accent
                            )
                        }

                        // Quick stats
                        QuickStatsGrid(
                            owedToYou: max(0, NSDecimalNumber(decimal: vm.overallNet).doubleValue),
                            youOwe: NSDecimalNumber(decimal: vm.pendingOwedCAD).doubleValue,
                            streak: vm.streakDays,
                            hideBalance: hideBalances,
                            accent: accent
                        )
                        .padding(.horizontal)

                        // AI suggest strip
                        if !vm.simplifiedTransactions.isEmpty {
                            AISuggestStrip(accent: accent)
                                .padding(.horizontal)
                        }

                        // Error banner
                        if let errorMessage = vm.error {
                            HStack(spacing: 12) {
                                Text(errorMessage)
                                    .font(.subheadline)
                                    .foregroundStyle(.white)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                Button { vm.error = nil } label: {
                                    Text("✕").font(.subheadline.weight(.semibold)).foregroundStyle(.white)
                                }
                            }
                            .padding(.horizontal, 16)
                            .padding(.vertical, 12)
                            .background(ChipInTheme.danger)
                            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .padding(.horizontal)
                            .transition(.opacity.combined(with: .move(edge: .top)))
                        }

                        // Recent activity
                        if !recentExpenses.isEmpty {
                            recentActivitySection
                        } else if vm.personBalances.isEmpty && recentExpenses.isEmpty && !vm.isLoading {
                            emptyPlaceholder
                        }
                    }
                    .padding(.bottom, 24)
                    // iPad: constrain to a centred 600-pt column so content doesn't
                    // stretch awkwardly on large displays.
                    .frame(
                        maxWidth: UIDevice.current.userInterfaceIdiom == .pad ? 600 : .infinity
                    )
                    .frame(maxWidth: .infinity)
                }
                .animation(ChipInTheme.spring, value: vm.error != nil)
                .animation(.easeInOut(duration: 0.32), value: vm.isLoading)
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar(.hidden, for: .navigationBar)
            .task {
                if let id = auth.currentUser?.id {
                    await loadAll(userId: id)
                }
            }
            .refreshable {
                if let id = auth.currentUser?.id { await loadAll(userId: id) }
            }
            .sheet(isPresented: $showProfile) {
                ProfileView().environment(auth)
            }
            .sheet(isPresented: $showRequestFriends) {
                FriendsView().environment(auth)
            }
            .sheet(item: $personSheet) { pb in
                PersonDetailView(balance: pb)
                    .environment(auth)
            }
            .onReceive(NotificationCenter.default.publisher(for: .dataDidUpdate)) { _ in
                debouncedRefreshTask?.cancel()
                debouncedRefreshTask = Task {
                    try? await Task.sleep(nanoseconds: 280_000_000)
                    guard !Task.isCancelled else { return }
                    if let id = auth.currentUser?.id { await loadAll(userId: id) }
                }
            }
        }
    }

    // MARK: - Header

    /// First word of display name, capped at 12 chars so the header never wraps
    private var shortName: String {
        let first = auth.currentUser?.displayName
            .components(separatedBy: " ").first ?? "there"
        return first.count > 12 ? String(first.prefix(12)) : first
    }

    private var homeHeader: some View {
        HStack(alignment: .center, spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(greetingText)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(ChipInTheme.tertiaryLabel)
                Text("Hey, \(shortName) 👋")
                    .font(.system(size: 22, weight: .bold, design: .rounded))
                    .foregroundStyle(ChipInTheme.label)
                    .lineLimit(1)
                    .minimumScaleFactor(0.85)
            }
            .layoutPriority(1)
            Spacer()
            HStack(spacing: 10) {
                ScoreBadgeView(
                    accent: accent,
                    liveStreak: vm.streakDays,
                    liveOverdue: abs(min(0, NSDecimalNumber(decimal: vm.overallNet).doubleValue)),
                    liveGroupCount: vm.personBalances.count
                )

                Button {
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                } label: {
                    ZStack {
                        Circle()
                            .fill(ChipInTheme.elevated)
                            .frame(width: 36, height: 36)
                        Image(systemName: "bell.fill")
                            .font(.system(size: 15))
                            .foregroundStyle(ChipInTheme.secondaryLabel)
                    }
                }
                .buttonStyle(.plain)

                Button { showProfile = true } label: {
                    let initial = String(auth.currentUser?.displayName.prefix(1) ?? "?").uppercased()
                    ZStack {
                        Circle()
                            .fill(accent)
                            .frame(width: 36, height: 36)
                        Text(initial)
                            .font(.system(size: 14, weight: .bold, design: .rounded))
                            .foregroundStyle(.black)
                    }
                }
                .buttonStyle(.plain)
            }
        }
    }

    private var greetingText: String {
        let hour = Calendar.current.component(.hour, from: Date())
        switch hour {
        case 5..<12:  return "Good morning"
        case 12..<17: return "Good afternoon"
        case 17..<21: return "Good evening"
        default:      return "Good night"
        }
    }

    // MARK: - Recent Activity

    private var recentActivitySection: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                sectionLabel("Recent activity")
                Spacer()
                Text("See all →")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(accent)
            }
            .padding(.horizontal)

            VStack(spacing: 8) {
                ForEach(recentExpenses) { expense in
                    ActivityMiniRow(expense: expense)
                        .padding(.horizontal)
                }
            }
        }
    }

    private var emptyPlaceholder: some View {
        VStack(spacing: 16) {
            ChipMascotView(mood: .neutral, size: 72, accent: accent)
            VStack(spacing: 6) {
                Text("You're all clear!")
                    .font(.system(size: 17, weight: .bold, design: .rounded))
                    .foregroundStyle(ChipInTheme.label)
                Text("Tap + to split your first expense")
                    .font(.system(size: 14))
                    .foregroundStyle(ChipInTheme.tertiaryLabel)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(32)
        .background(ChipInTheme.card)
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .padding(.horizontal)
    }

    // MARK: - Data loading

    private func loadAll(userId: UUID) async {
        await vm.load(currentUserId: userId)
        recentExpenses = await fetchRecentExpenses()
    }

    private func fetchRecentExpenses() async -> [Expense] {
        let rows: [Expense] = (try? await supabase
            .from("expenses")
            .select()
            .order("created_at", ascending: false)
            .limit(2)
            .execute()
            .value) ?? []
        return Array(rows.prefix(2))
    }
}

// MARK: - Balance Hero Card

private struct BalanceHeroCard: View {
    let balance: Double
    let onSplit: () -> Void
    let onRequest: () -> Void
    var accent: Color
    var hideBalance: Bool

    @State private var displayBalance: Double = 0
    @State private var appeared = false

    private var isPositive: Bool { balance >= 0 }
    private var mood: ChipMood { balance > 50 ? .happy : balance < -50 ? .stressed : .neutral }
    private var balanceColor: Color { isPositive ? ChipInTheme.success : ChipInTheme.danger }

    var body: some View {
        ZStack {
            // Background
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .fill(
                    LinearGradient(
                        colors: [ChipInTheme.elevated, ChipInTheme.card],
                        startPoint: .topLeading, endPoint: .bottomTrailing
                    )
                )

            // Glow bloom
            Circle()
                .fill(isPositive ? ChipInTheme.success.opacity(0.15) : ChipInTheme.danger.opacity(0.12))
                .frame(width: 180, height: 180)
                .blur(radius: 50)
                .offset(x: 80, y: -50)
                .clipped()

            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .strokeBorder(Color.white.opacity(0.08), lineWidth: 1)

            VStack(spacing: 0) {
                HStack(alignment: .center, spacing: 10) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Net balance")
                            .font(.system(size: 10.5, weight: .semibold))
                            .tracking(1.4)
                            .textCase(.uppercase)
                            .foregroundStyle(ChipInTheme.tertiaryLabel)

                        if hideBalance {
                            Text("••••••")
                                .font(.system(size: 46, weight: .bold, design: .rounded))
                                .foregroundStyle(balanceColor)
                                .lineLimit(1)
                        } else {
                            Text("\(isPositive ? "+" : "−")$\(String(format: "%.2f", abs(displayBalance)))")
                                .font(.system(size: 46, weight: .bold, design: .rounded))
                                .foregroundStyle(balanceColor)
                                .contentTransition(.numericText(value: displayBalance))
                                .minimumScaleFactor(0.5)
                                .lineLimit(1)
                        }

                        Text(isPositive ? "you're owed money ↑" : "you owe money ↓")
                            .font(.system(size: 13))
                            .foregroundStyle(ChipInTheme.secondaryLabel)
                    }
                    Spacer()
                    ChipMascotView(mood: mood, size: 62, accent: accent)
                }
                .padding(.bottom, 16)

                Divider().background(Color.white.opacity(0.07))
                    .padding(.bottom, 14)

                // Action buttons
                HStack(spacing: 8) {
                    Button(action: onSplit) {
                        Text("💸 Split")
                            .font(.system(size: 13.5, weight: .bold))
                            .foregroundStyle(.black)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 11)
                            .background(accent)
                            .clipShape(Capsule())
                            .shadow(color: accent.opacity(0.4), radius: 8, y: 3)
                    }
                    .buttonStyle(.plain)

                    actionChip("📥 Request", action: onRequest)
                    actionChip("✅ Settle", action: {})
                }
            }
            .padding(18)
        }
        .onAppear {
            guard !appeared else { return }
            appeared = true
            animateBalance()
        }
        .onChange(of: balance) { _, _ in animateBalance() }
    }

    private func animateBalance() {
        let target = balance
        let steps = 60
        let stepTime = 0.9 / Double(steps)
        var step = 0
        Timer.scheduledTimer(withTimeInterval: stepTime, repeats: true) { timer in
            step += 1
            let progress = Double(step) / Double(steps)
            let eased = 1 - pow(1 - progress, 4)
            displayBalance = target * eased
            if step >= steps { timer.invalidate(); displayBalance = target }
        }
    }

    private func actionChip(_ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(ChipInTheme.secondaryLabel)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 11)
                .background(ChipInTheme.elevated)
                .overlay(Capsule().strokeBorder(Color.white.opacity(0.08), lineWidth: 1))
                .clipShape(Capsule())
        }
        .buttonStyle(.plain)
    }
}

// MARK: - People Rail

private struct PeopleRailView: View {
    let balances: [PersonBalance]
    let onSelect: (PersonBalance) -> Void
    let onAddFriend: () -> Void
    var accent: Color

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                sectionLabel("People")
                Spacer()
                Button(action: onAddFriend) {
                    Text("See all →")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(accent)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 16) {
                    ForEach(balances) { pb in
                        PersonRailCard(pb: pb, accent: accent)
                            .onTapGesture { onSelect(pb) }
                    }

                    // Add button
                    Button(action: onAddFriend) {
                        VStack(spacing: 7) {
                            ZStack {
                                Circle()
                                    .fill(ChipInTheme.elevated)
                                    .frame(width: 54, height: 54)
                                    .overlay(
                                        Circle().strokeBorder(
                                            Color.white.opacity(0.08),
                                            style: StrokeStyle(lineWidth: 1.5, dash: [4])
                                        )
                                    )
                                Text("+")
                                    .font(.system(size: 22))
                                    .foregroundStyle(ChipInTheme.tertiaryLabel)
                            }
                            Text("Add")
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(ChipInTheme.tertiaryLabel)
                        }
                    }
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 4)
            }
        }
    }
}

private struct PersonRailCard: View {
    let pb: PersonBalance
    var accent: Color
    @State private var pressed = false

    private var isPositive: Bool { pb.net >= 0 }
    private var amtColor: Color { isPositive ? ChipInTheme.success : ChipInTheme.danger }
    private var displayName: String { pb.user.displayName }
    private var initial: String { String(displayName.prefix(1)).uppercased() }
    private var avatarColor: Color { ChipInTheme.avatarColor(for: pb.id.uuidString) }

    var body: some View {
        VStack(spacing: 7) {
            ZStack(alignment: .bottomTrailing) {
                Circle()
                    .fill(avatarColor.opacity(0.2))
                    .frame(width: 54, height: 54)
                    .overlay(
                        Text(initial)
                            .font(.system(size: 20, weight: .bold, design: .rounded))
                            .foregroundStyle(avatarColor)
                    )

                Circle()
                    .fill(isPositive ? ChipInTheme.success : ChipInTheme.danger)
                    .frame(width: 17, height: 17)
                    .overlay(
                        Text(isPositive ? "↑" : "↓")
                            .font(.system(size: 7, weight: .black))
                            .foregroundStyle(.black)
                    )
                    .overlay(Circle().strokeBorder(ChipInTheme.background, lineWidth: 2.5))
                    .offset(x: 2, y: 2)
            }

            VStack(spacing: 1) {
                Text(displayName.components(separatedBy: " ").first ?? displayName)
                    .font(.system(size: 12, weight: .semibold, design: .rounded))
                    .foregroundStyle(ChipInTheme.label)
                Text("$\(String(format: "%.2f", abs(NSDecimalNumber(decimal: pb.net).doubleValue)))")
                    .font(.system(size: 10.5, weight: .bold))
                    .foregroundStyle(amtColor)
            }
        }
        .scaleEffect(pressed ? 0.94 : 1.0)
        .animation(.spring(response: 0.3, dampingFraction: 0.7), value: pressed)
        .simultaneousGesture(
            DragGesture(minimumDistance: 0)
                .onChanged { _ in pressed = true }
                .onEnded { _ in pressed = false }
        )
    }
}

// MARK: - Quick Stats

private struct QuickStatsGrid: View {
    let owedToYou: Double
    let youOwe: Double
    let streak: Int
    let hideBalance: Bool
    var accent: Color

    private func fmt(_ v: Double) -> String {
        hideBalance ? "••••" : "$\(String(format: "%.2f", v))"
    }

    var body: some View {
        VStack(spacing: 10) {
            HStack(spacing: 10) {
                statTile(
                    label: "Owed to you",
                    value: fmt(owedToYou),
                    valueColor: ChipInTheme.success,
                    sub: owedToYou > 0 ? "from friends" : "all clear"
                )
                statTile(
                    label: "You owe",
                    value: fmt(youOwe),
                    valueColor: youOwe > 50 ? ChipInTheme.danger : accent,
                    sub: youOwe > 0 ? "to friends" : "nothing owed"
                )
            }

            // Streak banner
            HStack(spacing: 12) {
                Text("🔥").font(.system(size: 28))
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(streak)-day streak")
                        .font(.system(size: 15, weight: .bold, design: .rounded))
                        .foregroundStyle(ChipInTheme.label)
                    Text("Keep settling to stay hot")
                        .font(.system(size: 11.5))
                        .foregroundStyle(ChipInTheme.secondaryLabel)
                }
                Spacer()
                Text("+\(streak * 10)pts")
                    .font(.system(size: 11.5, weight: .bold))
                    .foregroundStyle(ChipInTheme.tertiary)
                    .padding(.horizontal, 11)
                    .padding(.vertical, 5)
                    .background(ChipInTheme.tertiary.opacity(0.18))
                    .overlay(
                        Capsule().strokeBorder(ChipInTheme.tertiary.opacity(0.28), lineWidth: 1)
                    )
                    .clipShape(Capsule())
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 13)
            .background(
                LinearGradient(
                    colors: [Color(hex: "#FBBF24").opacity(0.1), Color(hex: "#FF5F1F").opacity(0.06)],
                    startPoint: .leading, endPoint: .trailing
                )
            )
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .strokeBorder(ChipInTheme.tertiary.opacity(0.18), lineWidth: 1)
            )
        }
    }

    private func statTile(label: String, value: String, valueColor: Color, sub: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(label)
                .font(.system(size: 10, weight: .semibold))
                .tracking(1.0)
                .textCase(.uppercase)
                .foregroundStyle(ChipInTheme.tertiaryLabel)
            Text(value)
                .font(.system(size: 26, weight: .bold, design: .rounded))
                .foregroundStyle(valueColor)
                .contentTransition(.numericText())
            Text(sub)
                .font(.system(size: 11))
                .foregroundStyle(ChipInTheme.tertiaryLabel)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(ChipInTheme.card)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}

// MARK: - AI Suggest Strip

private struct AISuggestStrip: View {
    var accent: Color
    var body: some View {
        HStack(spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(Color(hex: "#A855F7").opacity(0.12))
                    .frame(width: 38, height: 38)
                Text("✦")
                    .font(.system(size: 16))
                    .foregroundStyle(Color(hex: "#A855F7"))
            }
            VStack(alignment: .leading, spacing: 2) {
                Text("Chip suggests")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Color(hex: "#A855F7"))
                Text("Settle with multiple friends at once")
                    .font(.system(size: 13))
                    .foregroundStyle(ChipInTheme.secondaryLabel)
            }
            Spacer()
            Text("View →")
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(Color(hex: "#A855F7"))
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 13)
        .background(ChipInTheme.card)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(Color(hex: "#A855F7").opacity(0.2), lineWidth: 1)
        )
    }
}

// MARK: - Activity Mini Row

private struct ActivityMiniRow: View {
    let expense: Expense

    private var emoji: String {
        ExpenseCategory(rawValue: expense.category)?.emoji ?? "💸"
    }

    var body: some View {
        HStack(spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(ChipInTheme.elevated)
                    .frame(width: 40, height: 40)
                Text(emoji)
                    .font(.system(size: 19))
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(expense.title)
                    .font(.system(size: 13.5, weight: .semibold, design: .rounded))
                    .foregroundStyle(ChipInTheme.label)
                    .lineLimit(1)
                Text(expense.createdAt, style: .relative)
                    .font(.system(size: 11.5))
                    .foregroundStyle(ChipInTheme.tertiaryLabel)
            }
            Spacer()
            Text("$\(String(format: "%.2f", NSDecimalNumber(decimal: expense.totalAmount).doubleValue))")
                .font(.system(size: 14, weight: .bold, design: .rounded))
                .foregroundStyle(ChipInTheme.secondaryLabel)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .background(ChipInTheme.card)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

// MARK: - Shared helpers

func sectionLabel(_ text: String) -> some View {
    Text(text)
        .font(.system(size: 11, weight: .semibold))
        .tracking(1.0)
        .textCase(.uppercase)
        .foregroundStyle(ChipInTheme.tertiaryLabel)
}
