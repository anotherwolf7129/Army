// Command line front end for HeatCore, so the planner can run anywhere Swift runs,
// including a GitHub Codespace opened from a browser. Holds no unit data.

import Foundation
import HeatCore

let usage = """
사용법 (Usage)

  swift run heat <온도지수 °C> [--work 강도] [--mopp 복장]
      보정 온도지수, 단계, 작업/휴식, 수분, 교대 인원을 계산합니다.
      예: swift run heat 27 --work heavy --mopp 4

  swift run heat lane <온도지수 °C> [--mopp 복장] <강도:위치 수> ...
      제독 스테이션별 필요 인원을 계산합니다.
      예: swift run heat lane 27 --mopp 4 heavy:2 moderate:2 easy:1

  swift run heat schedule <온도지수 °C> [--work 강도] [--mopp 복장] [--minutes 분]
      작업/휴식 시간표를 출력합니다. 기본 120분.
      예: swift run heat schedule 27 --work heavy --mopp 4

  swift run heat table
      TB MED 507 (2022) 표 3–2를 출력합니다.

옵션
  --work, -w      easy | moderate | heavy | very-heavy   (기본 moderate)
  --mopp, -m      none | 0 | 1 | 2 | 3 | 4               (기본 none)
  --partial-mopp  mopp4 | none   MOPP 1~3 처리 방식      (기본 mopp4)
  --minutes       schedule 길이 (분)
"""

struct UsageError: Error {
    let message: String
}

struct Options {
    var positional: [String] = []
    var work = WorkIntensity.moderate
    var mopp = MOPPLevel.none
    var policy = PartialMOPPPolicy.treatAsMOPP4
    var minutes = 120
}

func parseIntensity(_ text: String) throws -> WorkIntensity {
    switch text.lowercased() {
    case "easy": return .easy
    case "moderate": return .moderate
    case "heavy", "hard": return .heavy
    case "very-heavy", "veryheavy", "very_heavy": return .veryHeavy
    default:
        throw UsageError(message: "알 수 없는 작업 강도: \(text) (easy, moderate, heavy, very-heavy)")
    }
}

func parseMOPP(_ text: String) throws -> MOPPLevel {
    if text.lowercased() == "none" { return .none }
    guard let n = Int(text), n >= 0, let level = MOPPLevel(rawValue: n) else {
        throw UsageError(message: "알 수 없는 MOPP 단계: \(text) (none, 0~4)")
    }
    return level
}

func parseWBGT(_ text: String?) throws -> Double {
    guard let text else { throw UsageError(message: "온도지수(°C)를 입력하십시오.") }
    guard let c = Double(text), c.isFinite, (0...60).contains(c) else {
        throw UsageError(message: "온도지수는 0~60 °C 사이 숫자여야 합니다: \(text)")
    }
    return c
}

func parseOptions(_ args: ArraySlice<String>) throws -> Options {
    var options = Options()
    var iterator = args.makeIterator()

    func value(after flag: String) throws -> String {
        guard let next = iterator.next() else { throw UsageError(message: "\(flag) 뒤에 값이 필요합니다.") }
        return next
    }

    while let arg = iterator.next() {
        switch arg {
        case "--work", "-w":
            options.work = try parseIntensity(value(after: arg))
        case "--mopp", "-m":
            options.mopp = try parseMOPP(value(after: arg))
        case "--partial-mopp":
            switch try value(after: arg).lowercased() {
            case "mopp4": options.policy = .treatAsMOPP4
            case "none": options.policy = .noAdjustment
            default: throw UsageError(message: "--partial-mopp 값은 mopp4 또는 none입니다.")
            }
        case "--minutes":
            let text = try value(after: arg)
            guard let minutes = Int(text), (1...1440).contains(minutes) else {
                throw UsageError(message: "--minutes 값은 1~1440 사이 정수여야 합니다: \(text)")
            }
            options.minutes = minutes
        default:
            if arg.hasPrefix("-") && Double(arg) == nil {
                throw UsageError(message: "알 수 없는 옵션: \(arg)")
            }
            options.positional.append(arg)
        }
    }
    return options
}

func quarts(_ qt: Double) -> String {
    String(format: "%.2f L (%g qt)", Volume.liters(fromQuarts: qt), qt)
}

func printBanner() {
    if !TBMed507.verified {
        print("⚠️  \(TBMed507.unverifiedNotice)\n")
    }
}

func printWarnings(_ warnings: [HeatWarning]) {
    guard !warnings.isEmpty else { return }
    print("\n주의")
    for warning in warnings {
        print("  - \(warning.message)")
    }
}

func runAssess(_ options: Options) throws {
    guard options.positional.count <= 1 else {
        throw UsageError(message: "입력값이 너무 많습니다: \(options.positional.joined(separator: " "))")
    }
    let wbgtC = try parseWBGT(options.positional.first)
    let planner = HeatPlanner(partialMOPPPolicy: options.policy)
    let a = planner.assess(HeatInput(wbgtC: wbgtC, intensity: options.work, clothing: Clothing(mopp: options.mopp)))

    printBanner()
    print("입력           온도지수 \(String(format: "%.1f", wbgtC)) °C · \(options.work.koreanName) · \(options.mopp.label)")
    print("보정치         " + String(format: "+%.1f °C (+%g °F)", a.adjustmentC, a.adjustmentF))
    print("보정 온도지수  " + String(format: "%.1f °C (%.1f °F)", a.adjustedWBGTC, a.adjustedWBGTF))
    print("단계           \(a.unadjustedStage.koreanName) → \(a.adjustedStage.koreanName)")
    print("열 범주        \(a.category?.flag ?? "표 적용 범위 아래")")
    print("작업/휴식 (분) \(a.workRest.label)")
    print("교대 인원      위치당 \(CrewRotation.crewPerPosition(for: a.workRest))명")
    print("시간당 수분    \(a.quartsPerHour.map(quarts) ?? "평소대로")")
    if let hours = a.maxHoursAtTableRate {
        print("일일 한도까지  " + String(format: "%g 시간", hours))
    }
    printWarnings(a.warnings)
}

func runLane(_ options: Options) throws {
    var rest = options.positional[...]
    let wbgtC = try parseWBGT(rest.popFirst())
    guard !rest.isEmpty else {
        throw UsageError(message: "스테이션을 하나 이상 입력하십시오. 예: heavy:2 easy:1")
    }

    var stations: [Station] = []
    for (index, spec) in rest.enumerated() {
        let parts = spec.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 1 || parts.count == 2 else {
            throw UsageError(message: "스테이션 형식은 강도:위치 수 입니다: \(spec)")
        }
        let intensity = try parseIntensity(parts[0])
        var positions = 1
        if parts.count == 2 {
            guard let n = Int(parts[1]), (1...50).contains(n) else {
                throw UsageError(message: "위치 수는 1~50 사이 정수여야 합니다: \(spec)")
            }
            positions = n
        }
        let id = index + 1
        stations.append(Station(id: id, label: "Station \(id)", positions: positions, intensity: intensity))
    }

    let planner = HeatPlanner(partialMOPPPolicy: options.policy)
    let plan = CrewRotation.plan(stations: stations, wbgtC: wbgtC, clothing: Clothing(mopp: options.mopp),
                                 planner: planner)

    printBanner()
    print("온도지수 \(String(format: "%.1f", wbgtC)) °C · \(options.mopp.label)\n")
    for p in plan.stations {
        print("\(p.station.label) (\(p.station.intensity.koreanName))  "
              + "\(p.assessment.workRest.label) · \(p.crewPerPosition)명 × \(p.station.positions) = \(p.totalCrew)명")
    }
    print("합계  \(plan.totalCrew)명")

    var seen: [HeatWarning] = []
    for warning in plan.stations.flatMap(\.assessment.warnings) where !seen.contains(warning) {
        seen.append(warning)
    }
    printWarnings(seen)
}

func clock(_ minutes: Int) -> String {
    let m = minutes % 60
    return "\(minutes / 60):\(m < 10 ? "0" : "")\(m)"
}

func runSchedule(_ options: Options) throws {
    guard options.positional.count <= 1 else {
        throw UsageError(message: "입력값이 너무 많습니다: \(options.positional.joined(separator: " "))")
    }
    let wbgtC = try parseWBGT(options.positional.first)
    let planner = HeatPlanner(partialMOPPPolicy: options.policy)
    let a = planner.assess(HeatInput(wbgtC: wbgtC, intensity: options.work, clothing: Clothing(mopp: options.mopp)))

    printBanner()
    print("온도지수 \(String(format: "%.1f", wbgtC)) °C · \(options.work.koreanName) · \(options.mopp.label)"
          + " · 작업/휴식 \(a.workRest.label)\n")
    for segment in CycleSchedule.segments(for: a.workRest, totalMinutes: options.minutes) {
        let kind = segment.kind == .work ? "작업" : "휴식"
        print("\(clock(segment.startMinute)) – \(clock(segment.endMinute))  \(kind) \(segment.durationMinutes)분")
    }
    printWarnings(a.warnings)
}

func printTable() {
    printBanner()
    print("TB MED 507 (12 April 2022) 표 3–2 · 작업/휴식 (분) · 시간당 수분 (qt)\n")
    let bounds = TBMed507.categoryLowerBoundsF
    for category in HeatCategory.allCases {
        let i = category.rawValue - 1
        let range = i + 1 < bounds.count
            ? String(format: "%g–%.1f °F", bounds[i], bounds[i + 1] - 0.1)
            : String(format: "%g °F 이상", bounds[i])
        print("범주 \(category.flag)  \(range)")
        for intensity in WorkIntensity.allCases {
            let entry = category.entry(for: intensity)
            print("    \(intensity.koreanName)  \(entry.workRest.label)  " + String(format: "%g qt", entry.quartsPerHour))
        }
    }
    print("\n보호의(MOPP 4): 가벼운 작업 +\(String(format: "%g", TBMed507.mopp4EasyAddF)) °F,"
          + " 보통·힘든 작업 +\(String(format: "%g", TBMed507.mopp4ModerateHeavyAddF)) °F")
    print("수분 한도: 시간당 \(String(format: "%g", TBMed507.maxQuartsPerHour)) qt,"
          + " 하루 \(String(format: "%g", TBMed507.maxQuartsPerDay)) qt")
}

let args = Array(CommandLine.arguments.dropFirst())

do {
    let command = args.first ?? "help"
    switch command {
    case "help", "-h", "--help":
        print(usage)
    case "table":
        printTable()
    case "assess":
        try runAssess(parseOptions(args.dropFirst()))
    case "lane":
        try runLane(parseOptions(args.dropFirst()))
    case "schedule":
        try runSchedule(parseOptions(args.dropFirst()))
    default:
        guard Double(command) != nil else {
            throw UsageError(message: "알 수 없는 명령: \(command)")
        }
        try runAssess(parseOptions(args[...]))
    }
} catch let error as UsageError {
    FileHandle.standardError.write(Data("오류: \(error.message)\n\n\(usage)\n".utf8))
    exit(2)
} catch {
    FileHandle.standardError.write(Data("오류: \(error)\n".utf8))
    exit(1)
}
