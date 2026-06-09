import SwiftUI

struct GroupsView: View {
    @Environment(AuthManager.self) var auth
    @State private var vm = GroupsViewModel()
    @State private var showCreate = false
    @AppStorage("accentColor") private var accentColorHex = "#1ED760"

    private var accent: Color { Color(hex: accentColorHex) }

    private let columns = [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)]

    var body: some View {
        NavigationStack {
            ZStack {
                ChipInTheme.background.ignoresSafeArea()

                if vm.groups.isEmpty {
                    EmptyStateView(
                        emoji: "🏕️",
                        headline: "No groups yet",
                        subheadline: "Create a group for your apartment, a trip, or any shared adventure.",
                        actionLabel: "Create your first group",
                        action: { showCreate = true }
                    )
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    ScrollView {
                        VStack(spacing: 16) {
                            // 2-col album-art grid
                            LazyVGrid(columns: columns, spacing: 10) {
                                ForEach(vm.groups) { group in
                                    NavigationLink(destination: GroupDetailView(group: group)) {
                                        GroupAlbumCard(group: group)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                            .padding(.horizontal)

                            // Leaderboard teaser
                            if let first = vm.groups.first {
                                LeaderboardTeaser(groupName: first.name, accent: accent)
                                    .padding(.horizontal)
                            }
                        }
                        .padding(.top, 8)
                        .padding(.bottom, 24)
                    }
                }
            }
            .navigationTitle("Groups")
            .navigationBarTitleDisplayMode(.large)
            .toolbarBackground(ChipInTheme.surfaceHeader, for: .navigationBar)
            .toolbarColorScheme(.dark, for: .navigationBar)
            .toolbarBackground(.visible, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(action: { showCreate = true }) {
                        HStack(spacing: 5) {
                            Image(systemName: "plus")
                                .font(.system(size: 13, weight: .bold))
                            Text("New")
                                .font(.system(size: 13, weight: .bold))
                        }
                        .foregroundStyle(.black)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 7)
                        .background(accent)
                        .clipShape(Capsule())
                        .shadow(color: accent.opacity(0.4), radius: 6, y: 2)
                    }
                    .buttonStyle(.plain)
                }
            }
            .task {
                if let id = auth.currentUser?.id { await vm.load(userId: id) }
            }
            .sheet(isPresented: $showCreate) {
                CreateGroupSheet { name, emoji, colour in
                    if let id = auth.currentUser?.id {
                        await vm.createGroup(name: name, emoji: emoji, colour: colour, userId: id)
                    }
                }
            }
        }
    }
}

// MARK: - Album Art Card

private struct GroupAlbumCard: View {
    let group: Group
    @State private var pressed = false

    private var groupColor: Color { Color(hex: group.colour) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // Album art area
            ZStack(alignment: .topTrailing) {
                Rectangle()
                    .fill(
                        LinearGradient(
                            colors: [groupColor.opacity(0.5), groupColor.opacity(0.2)],
                            startPoint: .topLeading, endPoint: .bottomTrailing
                        )
                    )
                    .aspectRatio(1, contentMode: .fill)
                    .overlay(
                        Text(group.emoji)
                            .font(.system(size: 44))
                    )
            }

            // Name + member hint
            VStack(alignment: .leading, spacing: 3) {
                Text(group.name)
                    .font(.system(size: 13.5, weight: .bold, design: .rounded))
                    .foregroundStyle(ChipInTheme.label)
                    .lineLimit(1)
                Text("Tap to view")
                    .font(.system(size: 11))
                    .foregroundStyle(ChipInTheme.tertiaryLabel)
            }
            .padding(.horizontal, 11)
            .padding(.vertical, 10)
        }
        .background(ChipInTheme.card)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .scaleEffect(pressed ? 0.95 : 1.0)
        .animation(.spring(response: 0.3, dampingFraction: 0.7), value: pressed)
        .simultaneousGesture(
            DragGesture(minimumDistance: 0)
                .onChanged { _ in pressed = true }
                .onEnded   { _ in pressed = false }
        )
    }
}

// MARK: - Leaderboard Teaser

private struct LeaderboardTeaser: View {
    let groupName: String
    var accent: Color

    var body: some View {
        HStack(spacing: 13) {
            Text("🏆").font(.system(size: 26))
            VStack(alignment: .leading, spacing: 2) {
                Text("\(groupName) Hall of Fame")
                    .font(.system(size: 14, weight: .bold, design: .rounded))
                    .foregroundStyle(ChipInTheme.label)
                Text("See who spent the most this month")
                    .font(.system(size: 12))
                    .foregroundStyle(ChipInTheme.secondaryLabel)
            }
            Spacer()
            Text("→")
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(ChipInTheme.tertiary)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 14)
        .background(ChipInTheme.card)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(ChipInTheme.tertiary.opacity(0.18), lineWidth: 1)
        )
    }
}

// MARK: - Create Group Sheet (unchanged)

struct CreateGroupSheet: View {
    let onCreate: (String, String, String) async -> Void
    @Environment(\.dismiss) var dismiss
    @State private var name = ""
    @State private var emoji = "👥"
    @State private var colour = "#1ED760"

    private let colours = ["#1ED760", "#A855F7", "#F472B6", "#22D3EE", "#FF5F1F"]

    var body: some View {
        NavigationStack {
            Form {
                Section("Group Details") {
                    HStack {
                        Text("Icon").foregroundStyle(ChipInTheme.secondaryLabel)
                        Spacer()
                        TextField("", text: $emoji)
                            .multilineTextAlignment(.center)
                            .frame(width: 44)
                    }
                    TextField("Group name", text: $name)
                }
                Section("Colour") {
                    HStack(spacing: 16) {
                        ForEach(colours, id: \.self) { c in
                            Circle()
                                .fill(Color(hex: c))
                                .frame(width: 32, height: 32)
                                .overlay(Circle().stroke(.white, lineWidth: colour == c ? 3 : 0))
                                .onTapGesture { colour = c }
                        }
                    }
                    .padding(.vertical, 4)
                }
            }
            .navigationTitle("New Group")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Create") {
                        Task {
                            await onCreate(name, emoji, colour)
                            dismiss()
                        }
                    }
                    .disabled(name.isEmpty)
                }
            }
        }
    }
}
