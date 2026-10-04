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
            Text("검증 전 시제품입니다. 실제 판단은 국방부 지침과 의무 인원을 따르십시오.")
                .font(.footnote)
                .foregroundStyle(.white)
                .padding(8)
                .frame(maxWidth: .infinity)
                .background(.red)
        }
    }
}

extension WorkIntensity {
    var koreanName: String {
        switch self {
        case .easy: return "가벼운 작업"
        case .moderate: return "보통 작업"
        case .heavy: return "힘든 작업"
        case .veryHeavy: return "매우 힘든 작업"
        }
    }
}

extension MOPPLevel {
    var label: String { self == .none ? "일반 복장" : "MOPP \(rawValue)" }
}
