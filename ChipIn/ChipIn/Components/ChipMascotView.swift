import SwiftUI

enum ChipMood {
    case neutral, happy, stressed, party
}

/// Mood-reactive floating orb mascot — "Chip"
struct ChipMascotView: View {
    var mood: ChipMood = .neutral
    var size: CGFloat = 72
    var accent: Color = Color(hex: "#1ED760")
    var animated: Bool = true

    @State private var bouncing = false
    @State private var floatOffset: CGFloat = 0

    private var baseColor: Color {
        switch mood {
        case .neutral: return accent
        case .happy:   return Color(hex: "#05F272")
        case .stressed: return Color(hex: "#FF453A")
        case .party:   return Color(hex: "#FBBF24")
        }
    }

    private var glowColor: Color {
        switch mood {
        case .stressed: return Color(hex: "#FF453A")
        case .party:    return Color(hex: "#FBBF24")
        default:        return accent
        }
    }

    var body: some View {
        ZStack {
            // Party hat and sparkles
            if mood == .party {
                Triangle()
                    .fill(Color(hex: "#A855F7"))
                    .frame(width: size * 0.22, height: size * 0.22)
                    .offset(y: -size * 0.55)

                Text("✦")
                    .font(.system(size: size * 0.12))
                    .foregroundStyle(Color(hex: "#FBBF24"))
                    .offset(x: -size * 0.38, y: -size * 0.42)

                Text("✦")
                    .font(.system(size: size * 0.1))
                    .foregroundStyle(Color(hex: "#1ED760"))
                    .offset(x: size * 0.42, y: -size * 0.38)
            }

            // Body
            ZStack {
                // Base gradient
                Circle()
                    .fill(
                        RadialGradient(
                            colors: [baseColor.opacity(0.95), baseColor, baseColor.opacity(0.65)],
                            center: UnitPoint(x: 0.35, y: 0.28),
                            startRadius: 0,
                            endRadius: size * 0.55
                        )
                    )
                    .frame(width: size, height: size)

                // Shine overlay
                Circle()
                    .fill(
                        RadialGradient(
                            colors: [Color.white.opacity(0.45), Color.clear],
                            center: UnitPoint(x: 0.3, y: 0.22),
                            startRadius: 0,
                            endRadius: size * 0.38
                        )
                    )
                    .frame(width: size, height: size)

                // Blush for happy/party
                if mood == .happy || mood == .party {
                    HStack(spacing: size * 0.28) {
                        Ellipse()
                            .fill(Color(hex: "#FF5FA0").opacity(0.28))
                            .frame(width: size * 0.18, height: size * 0.14)
                        Ellipse()
                            .fill(Color(hex: "#FF5FA0").opacity(0.28))
                            .frame(width: size * 0.18, height: size * 0.14)
                    }
                    .offset(y: size * 0.14)
                }

                // Eyes
                SwiftUI.Group {
                    switch mood {
                    case .neutral:
                        neutralEyes
                    case .happy:
                        happyEyes
                    case .stressed:
                        stressedEyes
                    case .party:
                        partyEyes
                    }
                }

                // Mouth
                SwiftUI.Group {
                    switch mood {
                    case .happy, .party:
                        SmilePath(size: size, flip: false)
                            .stroke(Color.black.opacity(0.75), style: StrokeStyle(lineWidth: size * 0.042, lineCap: .round))
                            .offset(y: size * 0.12)
                    case .stressed:
                        SmilePath(size: size, flip: true)
                            .stroke(Color.black.opacity(0.75), style: StrokeStyle(lineWidth: size * 0.042, lineCap: .round))
                            .offset(y: size * 0.2)
                    case .neutral:
                        SmilePath(size: size, flip: false)
                            .stroke(Color.black.opacity(0.55), style: StrokeStyle(lineWidth: size * 0.036, lineCap: .round))
                            .offset(y: size * 0.14)
                            .scaleEffect(x: 0.7, y: 0.55)
                    }
                }

                // Coin badge
                ZStack {
                    Circle()
                        .fill(Color.black.opacity(0.25))
                        .frame(width: size * 0.22, height: size * 0.22)
                    Text("¢")
                        .font(.system(size: size * 0.12, weight: .bold))
                        .foregroundStyle(Color.white.opacity(0.75))
                }
                .offset(x: size * 0.28, y: size * 0.26)
            }
            // Clip ALL face elements to the circle so nothing bleeds outside
            .clipShape(Circle())
            // Shadow is applied after clipping so it still renders outside
            .shadow(color: glowColor.opacity(0.5), radius: size * 0.22, x: 0, y: 0)

            // Ground shadow
            Ellipse()
                .fill(Color.black.opacity(0.18))
                .frame(width: size * 0.5, height: size * 0.08)
                .blur(radius: 3)
                .offset(y: size * 0.56)
        }
        .offset(y: animated ? floatOffset : 0)
        .scaleEffect(bouncing ? 1.28 : 1.0)
        .onAppear {
            guard animated else { return }
            withAnimation(
                .easeInOut(duration: 3.8).repeatForever(autoreverses: true)
            ) {
                floatOffset = -size * 0.07
            }
        }
        .onTapGesture {
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            withAnimation(.spring(response: 0.28, dampingFraction: 0.5)) {
                bouncing = true
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.52) {
                withAnimation(.spring(response: 0.28, dampingFraction: 0.6)) {
                    bouncing = false
                }
            }
        }
    }

    // MARK: - Eye styles

    private var neutralEyes: some View {
        HStack(spacing: size * 0.22) {
            Circle().fill(Color.black.opacity(0.72)).frame(width: size * 0.1, height: size * 0.1)
            Circle().fill(Color.black.opacity(0.72)).frame(width: size * 0.1, height: size * 0.1)
        }
        .offset(y: -size * 0.04)
    }

    private var happyEyes: some View {
        HStack(spacing: size * 0.22) {
            // Star-like arc eyes (squinted happy)
            ArchEye(size: size)
            ArchEye(size: size)
        }
        .offset(y: -size * 0.04)
    }

    // White-sclera eyeball with dark pupil — clearly visible on any body colour
    private func stressEyeball(tiltDown: Bool) -> some View {
        ZStack {
            // White sclera
            Ellipse()
                .fill(Color.white.opacity(0.92))
                .frame(width: size * 0.18, height: size * 0.15)
            // Dark pupil, nudged slightly down for a worried look
            Circle()
                .fill(Color.black)
                .frame(width: size * 0.08, height: size * 0.08)
                .offset(y: size * 0.025)
        }
    }

    private var stressedEyes: some View {
        VStack(spacing: size * 0.04) {
            // Brows — two short angled strokes above the eyes
            HStack(spacing: size * 0.16) {
                RoundedRectangle(cornerRadius: 2)
                    .fill(Color.black.opacity(0.8))
                    .frame(width: size * 0.15, height: size * 0.035)
                    .rotationEffect(.degrees(-20))
                RoundedRectangle(cornerRadius: 2)
                    .fill(Color.black.opacity(0.8))
                    .frame(width: size * 0.15, height: size * 0.035)
                    .rotationEffect(.degrees(20))
            }
            // Eyes
            HStack(spacing: size * 0.16) {
                stressEyeball(tiltDown: false)
                stressEyeball(tiltDown: false)
            }
        }
        .offset(y: -size * 0.07)
    }

    private var partyEyes: some View {
        HStack(spacing: size * 0.22) {
            Text("✦").font(.system(size: size * 0.16)).foregroundStyle(Color.black.opacity(0.8))
            Text("✦").font(.system(size: size * 0.16)).foregroundStyle(Color.black.opacity(0.8))
        }
        .offset(y: -size * 0.04)
    }
}

// MARK: - Helper shapes

private struct SmilePath: Shape {
    let size: CGFloat
    let flip: Bool

    func path(in rect: CGRect) -> Path {
        var p = Path()
        let w = size * 0.32
        let h = size * 0.1
        let cx = rect.midX
        let cy = rect.midY
        if flip {
            p.move(to: CGPoint(x: cx - w / 2, y: cy + h))
            p.addQuadCurve(to: CGPoint(x: cx + w / 2, y: cy + h),
                           control: CGPoint(x: cx, y: cy - h))
        } else {
            p.move(to: CGPoint(x: cx - w / 2, y: cy - h))
            p.addQuadCurve(to: CGPoint(x: cx + w / 2, y: cy - h),
                           control: CGPoint(x: cx, y: cy + h))
        }
        return p
    }
}

private struct ArchEye: View {
    let size: CGFloat
    var body: some View {
        Path { p in
            let w = size * 0.11
            p.move(to: CGPoint(x: 0, y: w * 0.5))
            p.addQuadCurve(to: CGPoint(x: w, y: w * 0.5),
                           control: CGPoint(x: w * 0.5, y: -w * 0.3))
        }
        .stroke(Color.black.opacity(0.8), style: StrokeStyle(lineWidth: size * 0.036, lineCap: .round))
        .frame(width: size * 0.11, height: size * 0.1)
    }
}

private struct WorriedBrow: Shape {
    let size: CGFloat
    let flipX: Bool

    func path(in rect: CGRect) -> Path {
        var p = Path()
        let w = size * 0.13
        let h = size * 0.04
        if flipX {
            p.move(to: CGPoint(x: 0, y: h))
            p.addQuadCurve(to: CGPoint(x: w, y: 0), control: CGPoint(x: w * 0.5, y: -h))
        } else {
            p.move(to: CGPoint(x: 0, y: 0))
            p.addQuadCurve(to: CGPoint(x: w, y: h), control: CGPoint(x: w * 0.5, y: -h))
        }
        return p
    }
}

private struct Triangle: Shape {
    func path(in rect: CGRect) -> Path {
        Path { p in
            p.move(to: CGPoint(x: rect.midX, y: rect.minY))
            p.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
            p.addLine(to: CGPoint(x: rect.minX, y: rect.maxY))
            p.closeSubpath()
        }
    }
}
