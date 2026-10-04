import XCTest
@testable import HeatCore

final class ConversionTests: XCTestCase {
    func testCelsiusFahrenheitRoundTrip() {
        XCTAssertEqual(WBGT.fahrenheit(fromCelsius: 32), 89.6, accuracy: 1e-9)
        XCTAssertEqual(WBGT.celsius(fromFahrenheit: 90), 32.222, accuracy: 1e-3)
        XCTAssertEqual(WBGT.celsius(fromFahrenheit: WBGT.fahrenheit(fromCelsius: 27.3)), 27.3, accuracy: 1e-9)
    }

    func testClothingAdjustmentsInCelsius() {
        XCTAssertEqual(WBGT.celsiusDelta(fromFahrenheitDelta: TBMed507.mopp4EasyAddF), 5.6, accuracy: 0.05)
        XCTAssertEqual(WBGT.celsiusDelta(fromFahrenheitDelta: TBMed507.mopp4ModerateHeavyAddF), 11.1, accuracy: 0.05)
    }

    func testFluidLimitsInLiters() {
        XCTAssertEqual(Volume.liters(fromQuarts: TBMed507.maxQuartsPerHour), 1.42, accuracy: 0.01)
        XCTAssertEqual(Volume.liters(fromQuarts: TBMed507.maxQuartsPerDay), 11.36, accuracy: 0.01)
    }
}

final class TableTests: XCTestCase {
    func testEveryCategoryHasEveryIntensity() {
        XCTAssertEqual(TBMed507.table.count, 5)
        for row in TBMed507.table {
            for intensity in WorkIntensity.allCases {
                XCTAssertNotNil(row[intensity])
            }
        }
    }

    func testCyclesFillAnHourAndWaterStaysUnderHourlyLimit() {
        for row in TBMed507.table {
            for entry in row.values {
                XCTAssertEqual(entry.workRest.cycleMinutes, 60)
                XCTAssertLessThanOrEqual(entry.quartsPerHour, TBMed507.maxQuartsPerHour)
            }
        }
    }

    /// Hotter categories and harder work never allow more work time per hour.
    func testTableIsMonotonic() {
        for intensity in WorkIntensity.allCases {
            let work = HeatCategory.allCases.map { $0.entry(for: intensity).workRest.workMinutes }
            XCTAssertEqual(work, work.sorted(by: >), "work time should not rise with category for \(intensity)")
        }
        for category in HeatCategory.allCases {
            let work = WorkIntensity.allCases.map { category.entry(for: $0).workRest.workMinutes }
            XCTAssertEqual(work, work.sorted(by: >), "work time should not rise with intensity in \(category)")
        }
    }

    func testCategoryBoundaries() {
        XCTAssertNil(HeatCategory(wbgtF: 77.9))
        XCTAssertEqual(HeatCategory(wbgtF: 78.0), .one)
        XCTAssertEqual(HeatCategory(wbgtF: 81.9), .one)
        XCTAssertEqual(HeatCategory(wbgtF: 82.0), .two)
        XCTAssertEqual(HeatCategory(wbgtF: 85.0), .three)
        XCTAssertEqual(HeatCategory(wbgtF: 88.0), .four)
        XCTAssertEqual(HeatCategory(wbgtF: 89.9), .four)
        XCTAssertEqual(HeatCategory(wbgtF: 90.0), .five)
        XCTAssertEqual(HeatCategory(wbgtF: 110.0), .five)
    }

    /// Spot checks against Table 3–2 of the 12 April 2022 edition.
    func testHottestCategoryRow() {
        XCTAssertEqual(HeatCategory.five.entry(for: .easy), TableEntry(.noLimit, 1.0))
        XCTAssertEqual(HeatCategory.five.entry(for: .moderate), TableEntry(.cycle(20, 40), 1.0))
        XCTAssertEqual(HeatCategory.five.entry(for: .heavy), TableEntry(.cycle(15, 45), 1.0))
        XCTAssertEqual(HeatCategory.five.entry(for: .veryHeavy), TableEntry(.cycle(10, 50), 1.0))
    }

    func testRowsThatChangedFrom2003() {
        XCTAssertEqual(HeatCategory.two.entry(for: .moderate), TableEntry(.noLimit, 0.75))
        XCTAssertEqual(HeatCategory.three.entry(for: .moderate), TableEntry(.noLimit, 0.75))
        XCTAssertEqual(HeatCategory.four.entry(for: .moderate), TableEntry(.cycle(50, 10), 0.75))
        XCTAssertEqual(HeatCategory.one.entry(for: .veryHeavy), TableEntry(.cycle(20, 40), 1.0))
        XCTAssertEqual(HeatCategory.two.entry(for: .veryHeavy), TableEntry(.cycle(15, 45), 1.0))
    }
}

final class KoreanStageTests: XCTestCase {
    let t = KoreanStageThresholds.default

    func testConfirmedThresholds() {
        XCTAssertEqual(t.stage(forWBGTC: 29.49), .prepare)
        XCTAssertEqual(t.stage(forWBGTC: 29.5), .adjust)
        XCTAssertEqual(t.stage(forWBGTC: 31.99), .restrict)
        XCTAssertEqual(t.stage(forWBGTC: 32.0), .stop)
        XCTAssertEqual(t.stage(forWBGTC: 20.0), .observe)
    }

    func testInvalidThresholdsFallBackToDefault() {
        let planner = HeatPlanner(thresholds: KoreanStageThresholds(prepare: 30, adjust: 29, restrict: 31, stop: 32))
        let a = planner.assess(HeatInput(wbgtC: 29.6, intensity: .easy))
        XCTAssertEqual(a.adjustedStage, .adjust)
        XCTAssertTrue(a.warnings.contains(.invalidThresholdsUsedDefault))
    }
}

final class AssessmentTests: XCTestCase {
    let planner = HeatPlanner()

    /// The headline case: a reading of 27 becomes about 38 for heavy work in MOPP 4.
    func testDeconCrewInMOPP4() {
        let a = planner.assess(HeatInput(wbgtC: 27, intensity: .heavy, clothing: Clothing(mopp: .mopp4)))
        XCTAssertEqual(a.adjustmentF, 20)
        XCTAssertEqual(a.adjustedWBGTF, 100.6, accuracy: 1e-9)
        XCTAssertEqual(a.adjustedWBGTC, 38.1, accuracy: 0.05)
        XCTAssertEqual(a.category, .five)
        XCTAssertEqual(a.workRest, .cycle(15, 45))
        XCTAssertEqual(a.quartsPerHour, 1.0)
        XCTAssertEqual(a.unadjustedStage, .prepare)
        XCTAssertEqual(a.adjustedStage, .stop)
        XCTAssertTrue(a.warnings.contains(.koreanStageRaised(from: .prepare, to: .stop)))
        XCTAssertTrue(a.warnings.contains(.atOrAboveStopLine))
        XCTAssertEqual(a.maxHoursAtTableRate, 12)
    }

    func testSameReadingInUniform() {
        let a = planner.assess(HeatInput(wbgtC: 27, intensity: .easy))
        XCTAssertEqual(a.adjustmentF, 0)
        XCTAssertEqual(a.category, .one)
        XCTAssertEqual(a.workRest, .noLimit)
        XCTAssertEqual(a.quartsPerHour, 0.5)
        XCTAssertEqual(a.maxHoursAtTableRate, 24)
        XCTAssertFalse(a.warnings.contains(where: { if case .koreanStageRaised = $0 { return true }; return false }))
    }

    func testEasyWorkInMOPP4AddsTenF() {
        let a = planner.assess(HeatInput(wbgtC: 27, intensity: .easy, clothing: Clothing(mopp: .mopp4)))
        XCTAssertEqual(a.adjustmentF, 10)
        XCTAssertEqual(a.category, .five)
        XCTAssertEqual(a.workRest, .noLimit)
    }

    func testBelowTable() {
        let a = planner.assess(HeatInput(wbgtC: 24, intensity: .heavy))
        XCTAssertNil(a.category)
        XCTAssertEqual(a.workRest, .noLimit)
        XCTAssertNil(a.quartsPerHour)
        XCTAssertNil(a.litersPerHour)
        XCTAssertNil(a.maxHoursAtTableRate)
    }

    func testVeryHeavyWorkInMOPP4UsesHeavyValueAndWarns() {
        let a = planner.assess(HeatInput(wbgtC: 27, intensity: .veryHeavy, clothing: Clothing(mopp: .mopp4)))
        XCTAssertEqual(a.adjustmentF, 20)
        XCTAssertEqual(a.workRest, .cycle(10, 50))
        XCTAssertTrue(a.warnings.contains(.veryHeavyAdjustmentAssumed))

        let heavy = planner.assess(HeatInput(wbgtC: 27, intensity: .heavy, clothing: Clothing(mopp: .mopp4)))
        XCTAssertFalse(heavy.warnings.contains(.veryHeavyAdjustmentAssumed))
        let uniform = planner.assess(HeatInput(wbgtC: 27, intensity: .veryHeavy))
        XCTAssertFalse(uniform.warnings.contains(.veryHeavyAdjustmentAssumed))
    }

    func testPartialMOPPDefaultsToMOPP4Adjustment() {
        let a = planner.assess(HeatInput(wbgtC: 27, intensity: .moderate, clothing: Clothing(mopp: .mopp2)))
        XCTAssertEqual(a.adjustmentF, 20)
        XCTAssertTrue(a.warnings.contains(.partialMOPPNoPublishedValue(.treatAsMOPP4)))

        let lenient = HeatPlanner(partialMOPPPolicy: .noAdjustment)
            .assess(HeatInput(wbgtC: 27, intensity: .moderate, clothing: Clothing(mopp: .mopp2)))
        XCTAssertEqual(lenient.adjustmentF, 0)
        XCTAssertTrue(lenient.warnings.contains(.partialMOPPNoPublishedValue(.noAdjustment)))
    }

    func testMOPP0AddsNothing() {
        let a = planner.assess(HeatInput(wbgtC: 27, intensity: .heavy, clothing: Clothing(mopp: .mopp0)))
        XCTAssertEqual(a.adjustmentF, 0)
    }

    func testUnverifiedTableIsFlagged() {
        let a = planner.assess(HeatInput(wbgtC: 27, intensity: .easy))
        XCTAssertEqual(a.warnings.contains(.tableUnverified), !TBMed507.verified)
    }
}

final class CrewRotationTests: XCTestCase {
    func testCrewPerPosition() {
        XCTAssertEqual(CrewRotation.crewPerPosition(for: .noLimit), 1)
        XCTAssertEqual(CrewRotation.crewPerPosition(for: .cycle(50, 10)), 2)
        XCTAssertEqual(CrewRotation.crewPerPosition(for: .cycle(40, 20)), 2)
        XCTAssertEqual(CrewRotation.crewPerPosition(for: .cycle(30, 30)), 2)
        XCTAssertEqual(CrewRotation.crewPerPosition(for: .cycle(20, 40)), 3)
        XCTAssertEqual(CrewRotation.crewPerPosition(for: .cycle(15, 45)), 4)
        XCTAssertEqual(CrewRotation.crewPerPosition(for: .cycle(10, 50)), 6)
    }

    func testLanePlanUsesEachStationsIntensity() {
        let stations = [
            Station(id: 1, label: "Scrub", positions: 2, intensity: .heavy),
            Station(id: 2, label: "Check", positions: 1, intensity: .easy),
            Station(id: 3, label: "Carry", positions: 1, intensity: .veryHeavy),
        ]
        let plan = CrewRotation.plan(stations: stations, wbgtC: 27, clothing: Clothing(mopp: .mopp4))
        XCTAssertEqual(plan.stations[0].assessment.workRest, .cycle(15, 45))
        XCTAssertEqual(plan.stations[0].totalCrew, 8)
        XCTAssertEqual(plan.stations[1].assessment.workRest, .noLimit)
        XCTAssertEqual(plan.stations[1].totalCrew, 1)
        XCTAssertEqual(plan.stations[2].assessment.workRest, .cycle(10, 50))
        XCTAssertEqual(plan.stations[2].totalCrew, 6)
        XCTAssertEqual(plan.totalCrew, 15)
    }
}

final class CycleScheduleTests: XCTestCase {
    func testTwoHoursAtTenFifty() {
        let s = CycleSchedule.segments(for: .cycle(10, 50), totalMinutes: 120)
        XCTAssertEqual(s.map(\.kind), [.work, .rest, .work, .rest])
        XCTAssertEqual(s.map(\.startMinute), [0, 10, 60, 70])
        XCTAssertEqual(s.last?.endMinute, 120)
    }

    func testLastBlockIsCutShort() {
        let s = CycleSchedule.segments(for: .cycle(40, 20), totalMinutes: 50)
        XCTAssertEqual(s.map(\.durationMinutes), [40, 10])
    }

    func testNoLimitIsOneBlock() {
        let s = CycleSchedule.segments(for: .noLimit, totalMinutes: 90)
        XCTAssertEqual(s, [CycleSegment(kind: .work, startMinute: 0, durationMinutes: 90)])
    }

    func testSegmentLookup() {
        let s = CycleSchedule.segments(for: .cycle(20, 40), totalMinutes: 60)
        XCTAssertEqual(CycleSchedule.segment(at: 0, in: s)?.kind, .work)
        XCTAssertEqual(CycleSchedule.segment(at: 20, in: s)?.kind, .rest)
        XCTAssertNil(CycleSchedule.segment(at: 60, in: s))
        XCTAssertEqual(CycleSchedule.segments(for: .cycle(20, 40), totalMinutes: 0), [])
    }
}
