import SwiftUI
import HeatCore

@main
struct HeatPlannerApp: App {
    var body: some Scene {
        WindowGroup {
            TabView {
                AssessmentView()
                    .tabItem { Label("평가", systemImage: "thermometer.sun") }
                LaneView()
                    .tabItem { Label("교대", systemImage: "person.3") }
                CycleTimerView()
                    .tabItem { Label("타이머", systemImage: "timer") }
            }
        }
    }
}

/// Shown on every screen until the table has been checked against the official PDF.
struct UnverifiedBanner: View {
    var body: some View {
        if !TBMed507.verified {
            Text(TBMed507.unverifiedNotice)
                .font(.footnote)
                .foregroundStyle(.white)
                .padding(8)
                .frame(maxWidth: .infinity)
                .background(.red)
        }
    }
}
