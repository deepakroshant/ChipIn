import SwiftUI

// MARK: - Score Data

struct ChipInScoreData {
    var settled: Int = 31
    var total: Int = 38
    var avgDaysToSettle: Double = 2.4
    var currentStreak: Int = 7
    var overdueAmt: Double = 58.30
    var maxOverdue: Double = 200.0
    var groupCount: Int = 4

    var score: Int {
        let sr  = Double(settled) / Double(max(total, 1))
        let sp  = max(0, 1 - avgDaysToSettle / 14)
        let stk = min(Double(currentStreak) / 30, 1)
        let od  = max(0, 1 - overdueAmt / maxOverdue)
        let ga  = min(Double(groupCount) / 6, 1)
        let raw = sr * 0.35 + sp * 0.25 + stk * 0.15 + od * 0.15 + ga * 0.10
        return Int(300 + raw * 550)
    }

    var tier: ScoreTier {
        switch score {
        case 750...: return .excellent
        case 650..<750: return .good
        case 550..<650: return .fair
        default: return .needsWork
        }
    }

    var factors: [ScoreFactor] {
        let sr  = Double(settled) / Double(max(total, 1))
        let sp  = max(0, 1 - avgDaysToSettle / 14)
        let stk = min(Double(currentStreak) / 30, 1)
        let od  = max(0, 1 - overdueAmt / maxOverdue)
        let ga  = min(Double(groupCount) / 6, 1)
        return [
            ScoreFactor(icon: "✅", label: "Settlement Rate",
                        value: "\(Int(sr * 100))%", pct: sr, weight: "35%",
                        color: Color(hex: "#1ED760"),
                        desc: "\(settled)/\(total) paid back"),
            ScoreFactor(icon: "⚡", label: "Speed",
                        value: String(format: "%.1fd avg", avgDaysToSettle), pct: sp, weight: "25%",
                        color: Color(hex: "#22D3EE"),
                        desc: String(format: "Avg %.1f days to settle", avgDaysToSettle)),
            ScoreFactor(icon: "🔥", label: "Streak",
                        value: "\(currentStreak) days", pct: stk, weight: "15%",
                        color: Color(hex: "#FBBF24"),
                        desc: "\(currentStreak)-day settle streak"),
            ScoreFactor(icon: "💳", label: "Low Debt",
                        value: "$\(Int(overdueAmt)) owed", pct: od, weight: "15%",
                        color: Color(hex: "#A855F7"),
                        desc: String(format: "$%.2f currently owed", overdueAmt)),
            ScoreFactor(icon: "👥", label: "Group Activity",
                        value: "\(groupCount) groups", pct: ga, weight: "10%",
                        color: Color(hex: "#F472B6"),
                        desc: "Active in \(groupCount) groups"),
        ]
    }
}

enum ScoreTier {
    case excellent, good, fair, needsWork

    var label: String {
        switch self {
        case .excellent: return "Excellent"
        case .good:      return "Good"
        case .fair:      return "Fair"
        case .needsWork: return "Needs Work"
        }
    }

    var color: Color {
        switch self {
        case .excellent: return Color(hex: "#1ED760")
        case .good:      return Color(hex: "#22D3EE")
        case .fair:      return Color(hex: "#FBBF24")
        case .needsWork: return Color(hex: "#FF453A")
        }
    }

    var emoji: String {
        switch self {
        case .excellent: return "⭐"
        case .good:      return "👍"
        case .fair:      return "⚠️"
        case .needsWork: return "📉"
        }
    }
}

struct ScoreFactor: Identifiable {
    let id = UUID()
    let icon: String
    let label: String
    let value: String
    let pct: Double
    let weight: String
    let color: Color
    let desc: String
}

// MARK: - Semicircle Arc Shape

private struct SemicircleArc: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        let center = CGPoint(x: rect.midX, y: rect.maxY)
        let radius = rect.width / 2 - 1
        p.addArc(center: center, radius: radius,
                 startAngle: .degrees(180), endAngle: .degrees(0),
                 clockwise: false)
        return p
    }
}

// MARK: - Score Arc View

struct ScoreArcView: View {
    let score: Int
    let tier: ScoreTier
    var size: CGFloat = 160

    @State private var fillPct: Double = 0
    @State private var displayScore: Int = 0

    private var strokeW: CGFloat { size * 0.068 }
    private var arcW: CGFloat { size - strokeW }
    private var arcH: CGFloat { arcW / 2 }
    private var targetFill: Double { Double(max(score - 300, 0)) / 550.0 }

    var body: some View {
        ZStack {
            // Background track
            SemicircleArc()
                .stroke(Color.white.opacity(0.07),
                        style: StrokeStyle(lineWidth: strokeW, lineCap: .round))
                .frame(width: arcW, height: arcH)

            // Rainbow fill
            SemicircleArc()
                .trim(from: 0, to: fillPct)
                .stroke(
                    LinearGradient(
                        colors: [
                            Color(hex: "#FF453A"),
                            Color(hex: "#FBBF24"),
                            Color(hex: "#22D3EE"),
                            Color(hex: "#1ED760"),
                        ],
                        startPoint: .leading,
                        endPoint: .trailing
                    ),
                    style: StrokeStyle(lineWidth: strokeW, lineCap: .round)
                )
                .frame(width: arcW, height: arcH)
                .animation(.easeOut(duration: 1.2).delay(0.1), value: fillPct)

            // 300 / 850 labels
            HStack {
                Text("300")
                    .font(.system(size: 9.5))
                    .foregroundStyle(Color.white.opacity(0.25))
                Spacer()
                Text("850")
                    .font(.system(size: 9.5))
                    .foregroundStyle(Color.white.opacity(0.25))
            }
            .frame(width: arcW - strokeW)
            .offset(y: arcH * 0.38)

            // Score text — positioned in the wide lower interior of the arc
            // (positive Y = down = away from the arc stroke near the apex)
            VStack(spacing: 1) {
                Text("\(displayScore)")
                    .font(.system(size: size * 0.17, weight: .bold, design: .rounded))
                    .foregroundStyle(tier.color)
                    .monospacedDigit()
                Text("out of 850")
                    .font(.system(size: size * 0.072))
                    .foregroundStyle(Color.white.opacity(0.4))
            }
            .offset(y: arcH * 0.18)
        }
        .frame(width: size, height: arcH + strokeW + 20)
        .onAppear {
            fillPct = targetFill
            let target = score
            let steps = 60
            let interval = 1.4 / Double(steps)
            var step = 0
            Timer.scheduledTimer(withTimeInterval: interval, repeats: true) { t in
                step += 1
                let p = Double(step) / Double(steps)
                let e = 1 - pow(1 - p, 4)
                displayScore = Int(Double(target) * e)
                if step >= steps { t.invalidate(); displayScore = target }
            }
        }
    }
}

// MARK: - Score Badge (home header mini pill)

struct ScoreBadgeView: View {
    var accent: Color
    @State private var showDetail = false

    private let sd = ChipInScoreData()

    var body: some View {
        Button {
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            showDetail = true
        } label: {
            // Dark pill matching the design: ✦ icon · score · tier label
            HStack(spacing: 6) {
                ZStack {
                    Circle()
                        .fill(sd.tier.color.opacity(0.22))
                        .frame(width: 22, height: 22)
                    Text("✦")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(sd.tier.color)
                }
                Text("\(sd.score)")
                    .font(.system(size: 13, weight: .bold, design: .rounded))
                    .foregroundStyle(.white)
                    .monospacedDigit()
                Text(sd.tier.label)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(Color.white.opacity(0.5))
            }
            .padding(.leading, 6)
            .padding(.trailing, 12)
            .padding(.vertical, 6)
            .background(Color(hex: "#1A1A1A"))
            .overlay(Capsule().strokeBorder(Color.white.opacity(0.12), lineWidth: 1))
            .clipShape(Capsule())
        }
        .buttonStyle(.plain)
        .sheet(isPresented: $showDetail) {
            ScoreDetailSheet()
        }
    }
}

// MARK: - Score Card (profile)

struct ScoreCardView: View {
    var accent: Color
    @State private var showDetail = false

    private let sd = ChipInScoreData()

    var body: some View {
        Button {
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            showDetail = true
        } label: {
            HStack(spacing: 14) {
                ScoreArcView(score: sd.score, tier: sd.tier, size: 88)

                VStack(alignment: .leading, spacing: 4) {
                    Text("ChipIn Score")
                        .font(.system(size: 10, weight: .semibold))
                        .tracking(0.8)
                        .textCase(.uppercase)
                        .foregroundStyle(ChipInTheme.tertiaryLabel)

                    Text("\(sd.score)")
                        .font(.system(size: 34, weight: .bold, design: .rounded))
                        .foregroundStyle(sd.tier.color)
                        .monospacedDigit()

                    HStack(spacing: 6) {
                        Text("\(sd.tier.emoji) \(sd.tier.label)")
                            .font(.system(size: 11.5, weight: .bold))
                            .foregroundStyle(sd.tier.color)
                            .padding(.horizontal, 9).padding(.vertical, 3)
                            .background(sd.tier.color.opacity(0.2))
                            .overlay(Capsule().strokeBorder(sd.tier.color.opacity(0.35), lineWidth: 1))
                            .clipShape(Capsule())

                        Text("+18 this month")
                            .font(.system(size: 11))
                            .foregroundStyle(Color(hex: "#1ED760"))
                    }
                }

                Spacer()
                Image(systemName: "chevron.right")
                    .font(.system(size: 14))
                    .foregroundStyle(ChipInTheme.tertiaryLabel)
            }
            .padding(16)
            .background(
                LinearGradient(
                    colors: [sd.tier.color.opacity(0.1), ChipInTheme.card],
                    startPoint: .topLeading, endPoint: .bottomTrailing
                )
            )
            .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 20, style: .continuous)
                    .strokeBorder(sd.tier.color.opacity(0.25), lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
        .sheet(isPresented: $showDetail) {
            ScoreDetailSheet()
        }
    }
}

// MARK: - Score Detail Sheet

struct ScoreDetailSheet: View {
    @Environment(\.dismiss) private var dismiss
    private let sd = ChipInScoreData()

    var body: some View {
        ZStack {
            Color(hex: "#111111").ignoresSafeArea()

            ScrollView {
                VStack(spacing: 0) {
                    // Handle
                    RoundedRectangle(cornerRadius: 2, style: .continuous)
                        .fill(Color(hex: "#313131"))
                        .frame(width: 36, height: 4)
                        .padding(.top, 14)
                        .padding(.bottom, 6)

                    // Header row
                    HStack(alignment: .top) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text("ChipIn Score")
                                .font(.system(size: 22, weight: .bold, design: .rounded))
                                .foregroundStyle(.white)
                            Text("Your money-split reliability rating")
                                .font(.system(size: 13))
                                .foregroundStyle(Color(hex: "#B3B3B3"))
                        }
                        Spacer()
                        Text("\(sd.tier.emoji) \(sd.tier.label)")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(sd.tier.color)
                            .padding(.horizontal, 13).padding(.vertical, 5)
                            .background(sd.tier.color.opacity(0.12))
                            .overlay(Capsule().strokeBorder(sd.tier.color.opacity(0.4), lineWidth: 1))
                            .clipShape(Capsule())
                    }
                    .padding(.horizontal, 20)
                    .padding(.top, 12)
                    .padding(.bottom, 6)

                    // Arc gauge
                    ScoreArcView(score: sd.score, tier: sd.tier, size: 200)
                        .padding(.vertical, 8)

                    // Context stats
                    HStack(spacing: 8) {
                        contextTile("Top 22%", sub: "Percentile", color: Color(hex: "#1ED760"))
                        contextTile("+18", sub: "Last month", color: Color(hex: "#22D3EE"))
                        contextTile("#3 in Apt 4B", sub: "Rank", color: Color(hex: "#A855F7"))
                    }
                    .padding(.horizontal, 20)
                    .padding(.bottom, 24)

                    // Factors
                    VStack(alignment: .leading, spacing: 12) {
                        scoreSheetLabel("Score factors")
                            .padding(.horizontal, 16)

                        VStack(spacing: 0) {
                            ForEach(Array(sd.factors.enumerated()), id: \.offset) { idx, factor in
                                factorRow(factor)
                                if idx < sd.factors.count - 1 {
                                    Divider()
                                        .background(Color.white.opacity(0.07))
                                        .padding(.horizontal, 16)
                                }
                            }
                        }
                        .background(Color(hex: "#1C1C1C"))
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                        .padding(.horizontal, 16)
                    }

                    // How to improve
                    VStack(alignment: .leading, spacing: 12) {
                        scoreSheetLabel("How to improve")
                            .padding(.horizontal, 16)

                        VStack(spacing: 8) {
                            improveTip("⚡", text: "Settle debts within 24h to boost Speed score", action: "Settle now")
                            improveTip("💸", text: "Pay your biggest open debt first", action: "Pay now")
                            improveTip("🔥", text: "Keep your streak — 3 more days to a milestone", action: "View streak")
                        }
                        .padding(.horizontal, 16)
                    }
                    .padding(.top, 22)

                    Spacer(minLength: 48)
                }
            }
        }
        .presentationDetents([.large])
        .presentationDragIndicator(.hidden)
    }

    private func contextTile(_ value: String, sub: String, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(value)
                .font(.system(size: 14, weight: .bold, design: .rounded))
                .foregroundStyle(color)
            Text(sub)
                .font(.system(size: 10.5))
                .foregroundStyle(ChipInTheme.tertiaryLabel)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(10)
        .background(ChipInTheme.card)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    private func factorRow(_ factor: ScoreFactor) -> some View {
        HStack(spacing: 13) {
            ZStack {
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(factor.color.opacity(0.1))
                    .frame(width: 38, height: 38)
                Text(factor.icon)
                    .font(.system(size: 17))
            }
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text(factor.label)
                        .font(.system(size: 13.5, weight: .semibold, design: .rounded))
                        .foregroundStyle(ChipInTheme.label)
                    Spacer()
                    Text(factor.value)
                        .font(.system(size: 13, weight: .bold, design: .rounded))
                        .foregroundStyle(factor.color)
                }
                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        RoundedRectangle(cornerRadius: 2, style: .continuous)
                            .fill(Color.white.opacity(0.07))
                        RoundedRectangle(cornerRadius: 2, style: .continuous)
                            .fill(factor.color)
                            .frame(width: geo.size.width * factor.pct)
                    }
                }
                .frame(height: 4)
                Text("\(factor.desc) · \(factor.weight) weight")
                    .font(.system(size: 11))
                    .foregroundStyle(ChipInTheme.tertiaryLabel)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 13)
    }

    private func improveTip(_ icon: String, text: String, action: String) -> some View {
        HStack(spacing: 12) {
            Text(icon).font(.system(size: 20))
            Text(text)
                .font(.system(size: 12.5))
                .foregroundStyle(Color(hex: "#B3B3B3"))
                .lineLimit(2)
                .frame(maxWidth: .infinity, alignment: .leading)
            Text("\(action) →")
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(Color(hex: "#1ED760"))
                .fixedSize()
        }
        .padding(14)
        .background(ChipInTheme.card)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private func scoreSheetLabel(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 11, weight: .semibold))
            .tracking(1.0)
            .textCase(.uppercase)
            .foregroundStyle(ChipInTheme.tertiaryLabel)
    }
}
