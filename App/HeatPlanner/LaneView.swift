import SwiftUI
import HeatCore

/// Crew rotation for a decon lane. Stations use generic labels and counts only.
struct LaneView: View {
    @State private var wbgtC = 27.0
    @State private var mopp = MOPPLevel.mopp4
    @State private var stations: [Station] = [
        Station(id: 1, label: "Station 1", positions: 2, intensity: .heavy),
        Station(id: 2, label: "Station 2", positions: 2, intensity: .moderate),
        Station(id: 3, label: "Station 3", positions: 1, intensity: .easy),
    ]

    private var plan: LanePlan {
        CrewRotation.plan(stations: stations, wbgtC: wbgtC, clothing: Clothing(mopp: mopp))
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
                        Picker("복장", selection: $mopp) {
                            ForEach(MOPPLevel.allCases, id: \.self) { Text($0.label).tag($0) }
                        }
                    }
                    Section("스테이션") {
                        ForEach($stations) { $station in
                            VStack(alignment: .leading) {
                                TextField("이름", text: $station.label)
                                Stepper("위치 \(station.positions)", value: $station.positions, in: 1...10)
                                Picker("강도", selection: $station.intensity) {
                                    ForEach(WorkIntensity.allCases, id: \.self) { Text($0.koreanName).tag($0) }
                                }
                            }
                        }
                        .onDelete { stations.remove(atOffsets: $0) }
                        Button("스테이션 추가") {
                            let next = (stations.map(\.id).max() ?? 0) + 1
                            stations.append(Station(id: next, label: "Station \(next)", positions: 1, intensity: .moderate))
                        }
                    }
                    Section("필요 인원") {
                        ForEach(plan.stations, id: \.station.id) { p in
                            LabeledContent(p.station.label,
                                           value: "\(p.assessment.workRest.label) · \(p.crewPerPosition)명 × \(p.station.positions) = \(p.totalCrew)명")
                        }
                        LabeledContent("합계", value: "\(plan.totalCrew)명")
                    }
                }
            }
            .navigationTitle("제독 교대")
        }
    }
}
