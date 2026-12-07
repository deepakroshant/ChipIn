import SwiftUI
import UIKit

struct ContentView: View {
    @State private var selectedTab = 0
    @State private var showAddExpense = false
    @State private var sync = SyncManager()
    @State private var lastForegroundRefresh = Date.distantPast
    @Environment(AuthManager.self) var auth
    @Bindable private var toast = ToastManager.shared
    @AppStorage("accentColor") private var accentColorHex = "#1ED760"

    var body: some View {
        ZStack(alignment: .bottom) {
            // Screen content — @ViewBuilder property avoids Group+modifier issues
            currentScreen
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                // Push content above the custom tab bar
                .safeAreaInset(edge: .bottom) {
                    Color.clear.frame(height: 65)
                }

            // Custom Spotify-style tab bar
            // On iPad, constrain the tab bar to a centred column so it doesn't
            // stretch edge-to-edge across a 1024-pt wide display.
            CITabBar(
                selectedTab: $selectedTab,
                onAdd: { showAddExpense = true },
                accent: Color(hex: accentColorHex)
            )
            .frame(maxWidth: UIDevice.current.userInterfaceIdiom == .pad ? 600 : .infinity)
        }
        .ignoresSafeArea(.keyboard)
        .onChange(of: accentColorHex) { _, _ in
            ChipInNavigationAppearance.apply()
        }
        .overlay(alignment: .top) {
            if toast.isVisible, let msg = toast.message {
                ToastBannerView(text: msg)
                    .transition(.move(edge: .top).combined(with: .opacity))
                    .animation(.spring(response: 0.38, dampingFraction: 0.85), value: toast.isVisible)
            }
        }
        .sheet(isPresented: $showAddExpense) {
            AddExpenseView()
                .environment(auth)
        }
        .task {
            if auth.isAuthenticated {
                await NotificationManager.shared.flushPendingAPNSTokenIfNeeded()
                _ = await NotificationManager.shared.requestPermission()
            }
            await sync.startListening {
                NotificationCenter.default.post(name: .dataDidUpdate, object: nil)
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .chipInToast)) { note in
            guard let msg = note.userInfo?["message"] as? String else { return }
            ToastManager.shared.show(msg)
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
            guard auth.isAuthenticated else { return }
            let now = Date()
            guard now.timeIntervalSince(lastForegroundRefresh) > 1.2 else { return }
            lastForegroundRefresh = now
            NotificationCenter.default.post(name: .dataDidUpdate, object: nil)
        }
    }

    @ViewBuilder
    private var currentScreen: some View {
        switch selectedTab {
        case 0:
            HomeView(showAddExpense: $showAddExpense)
        case 1:
            ActivityFeedView()
                .environment(auth)
        case 2:
            GroupsView()
                .environment(auth)
        case 3:
            InsightsView()
                .environment(auth)
        default:
            ProfileView()
                .environment(auth)
        }
    }
}

// MARK: - Custom Tab Bar

private struct CITabBar: View {
    @Binding var selectedTab: Int
    let onAdd: () -> Void
    let accent: Color

    private struct TabItem {
        let tag: Int
        let icon: String
        let label: String
    }

    private let leftTabs  = [TabItem(tag: 0, icon: "house.fill",    label: "Home"),
                              TabItem(tag: 1, icon: "bell.fill",     label: "Activity")]
    private let rightTabs = [TabItem(tag: 2, icon: "person.3.fill", label: "Groups"),
                              TabItem(tag: 3, icon: "chart.bar.fill", label: "Insights")]

    var body: some View {
        VStack(spacing: 0) {
            // Top separator
            Rectangle()
                .fill(Color.white.opacity(0.07))
                .frame(height: 0.5)

            HStack(alignment: .center, spacing: 0) {
                // Left tabs
                ForEach(leftTabs, id: \.tag) { tab in
                    tabButton(tab)
                }

                // Center FAB
                fabButton

                // Right tabs
                ForEach(rightTabs, id: \.tag) { tab in
                    tabButton(tab)
                }
            }
            .padding(.top, 10)
            .padding(.bottom, 10)
        }
        // Background extends into the home-indicator zone; icons stay above it
        .background {
            ZStack {
                Color(hex: "#0A0A0A").opacity(0.96)
                Rectangle().fill(.ultraThinMaterial)
            }
            .ignoresSafeArea(edges: .bottom)
        }
    }

    private func tabButton(_ tab: TabItem) -> some View {
        let isActive = selectedTab == tab.tag
        return Button {
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            withAnimation(.spring(response: 0.45, dampingFraction: 0.84)) {
                selectedTab = tab.tag
            }
        } label: {
            VStack(spacing: 4) {
                Image(systemName: tab.icon)
                    .font(.system(size: 20))
                    .scaleEffect(isActive ? 1.14 : 1.0)
                    .offset(y: isActive ? -2 : 0)
                Text(tab.label)
                    .font(.system(size: 9.5, weight: isActive ? .bold : .regular))
            }
            .foregroundStyle(isActive ? accent : Color(hex: "#535353"))
            .frame(maxWidth: .infinity)
            .animation(.spring(response: 0.45, dampingFraction: 0.84), value: isActive)
        }
        .buttonStyle(.plain)
    }

    private var fabButton: some View {
        Button {
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            onAdd()
        } label: {
            ZStack {
                Circle()
                    .fill(accent)
                    .frame(width: 52, height: 52)
                    .shadow(color: accent.opacity(0.45), radius: 12, y: 4)
                Image(systemName: "plus")
                    .font(.system(size: 22, weight: .semibold))
                    .foregroundStyle(.black)
            }
            .offset(y: -16)
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity)
    }
}
