import SwiftUI
import HeatCore

/// Work/rest timer for whoever runs the lane. Runs only while the screen is open.
struct CycleTimerView: View {
    @State private var wbgtC = 27.0
    @State private var intensity = WorkIntensity.heavy
    @State private var mopp = MOPPLevel.mopp4
    @State private var start: Date?

    private var workRest: WorkRest {
        HeatPlanner().assess(HeatInput(wbgtC: wbgtC, intensity: intensity, clothing: Clothing(mopp: mopp))).workRest
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                UnverifiedBanner()
                Form {
                    Section {
                        Stepper(value: $wbgtC, in: 15...40, step: 0.1) {
                            Text("온도지수 \(wbgtC, specifier: "%.1f") °C")
                        }
                        Picker("작업 강도", selection: $intensity) {
                            ForEach(WorkIntensity.allCases, id: \.self) { Text($0.koreanName).tag($0) }
                        }
                        Picker("복장", selection: $mopp) {
                            ForEach(MOPPLevel.allCases, id: \.self) { Text($0.label).tag($0) }
                        }
                        LabeledContent("작업/휴식 (분)", value: workRest.label)
                    }
                    Section {
                        if let start {
                            TimelineView(.periodic(from: start, by: 1)) { context in
                                status(elapsed: context.date.timeIntervalSince(start))
                            }
                            Button("정지", role: .destructive) { self.start = nil }
                        } else {
                            Button("시작") { start = Date() }
                        }
                    }
                }
            }
            .navigationTitle("작업/휴식 타이머")
        }
    }

    @ViewBuilder
    private func status(elapsed: TimeInterval) -> some View {
        let minute = Int(elapsed / 60)
        // Repeat the one hour cycle for as long as the timer runs.
        let segments = CycleSchedule.segments(for: workRest, totalMinutes: 60)
        let inHour = minute % 60
        if let seg = CycleSchedule.segment(at: inHour, in: segments) {
            let remaining = Double(seg.endMinute * 60) - elapsed.truncatingRemainder(dividingBy: 3600)
            VStack(alignment: .leading) {
                Text(seg.kind == .work ? "작업" : "휴식").font(.largeTitle.bold())
                    .foregroundStyle(seg.kind == .work ? .orange : .green)
                Text("남은 시간 \(Int(remaining) / 60)분 \(Int(remaining) % 60)초")
            }
        }
    }
}
