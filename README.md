# 보호의 열 스트레스 플래너 (Heat Stress Planner for Protective Gear)

An offline iPhone tool for 간부 and the 지휘통제실. It takes the 온도지수 (WBGT, °C),
the MOPP level and the work intensity, then adds the clothing adjustment from the
US Army heat manual (TB MED 507). It shows the adjusted stage, the work/rest cycle,
water per hour and the crew needed to keep each decon station staffed.

> **This is an unverified prototype.** The MND 혹서기 교육지침 always overrides it.
> Medical staff and the 보안담당관 must review it before it guides any real decision.

## Ground rules

* The app holds formulas and public tables only. Never put unit names, locations,
  rosters, equipment counts or photos in the app, this repo or any chat.
* Station names in the rotation planner are generic labels ("Station 1").
* No network, no camera, no accounts. Nothing leaves the phone.

## Layout

| Path | What it is |
| --- | --- |
| `Sources/HeatCore/TBMed507.swift` | Every published number in one file |
| `Sources/HeatCore/HeatAssessment.swift` | Clothing adjustment and assessment |
| `Sources/HeatCore/KoreanStage.swift` | 관찰 / 대비 / 조정 / 제한 / 중지 mapping |
| `Sources/HeatCore/CrewRotation.swift` | People per position and per lane |
| `Sources/HeatCore/CycleSchedule.swift` | Work/rest timeline for the timer |
| `Tests/HeatCoreTests` | Unit tests (run on Linux or macOS) |
| `App/` | SwiftUI app shell (iOS 17) |

`HeatCore` has no UI and no Apple-only imports, so `swift test` runs anywhere,
including the GitHub Actions job in `.github/workflows/test.yml`.

## Running

```sh
swift test                       # core logic and tests
brew install xcodegen            # once
cd App && xcodegen && open HeatPlanner.xcodeproj
```

In GitHub Codespaces, the dev container in `.devcontainer/` comes with Swift,
so `swift test` works in a new codespace with no setup.

To install on your own iPhone, pick your device in Xcode and sign with a free
personal team.

## How the numbers work

1. Convert the reading to °F and add the clothing adjustment.
   MOPP 4 adds 10 °F (about 5.6 °C) for easy work and 20 °F (about 11.1 °C) for
   moderate or hard work. Body armor in humid weather adds 5 °F.
2. Look up the heat category (1 to 5) and read the work/rest cycle and water rate.
3. Cap water at 1.5 qt (about 1.4 L) per hour. Report how many hours the table
   rate can continue before the 12 qt (about 11.4 L) daily limit.
4. Map both the raw and adjusted readings onto the Korean five stage scale.
5. Crew per position is `ceil((work + rest) / work)`. A 10/50 cycle needs 6 people.

Design choices that medical staff should confirm:

* **MOPP 1 to 3** has no published adjustment. The default applies the MOPP 4 value
  and shows a warning. This can be switched to no adjustment.
* **MOPP 4 plus body armor** adds both values and shows a warning.
* **Korean stage thresholds** default to 26.5 / 29.5 / 31.0 / 32.0 °C. Public
  reporting confirms only 29.5 (조정) and 32 (중지). The other two come from the
  earlier four level rule. Units should confirm them against the guideline they
  received.

## Verification log

`TBMed507.verified` is `false`, and the app shows a red banner, until someone
checks every value in `TBMed507.swift` against the official PDF.

The values were entered from the widely distributed work/rest and water table.
The PDF could not be opened from the build environment, so they have not yet been
checked line by line against the April 2022 edition. One open question: an earlier
planning note said the hottest category allows hard work at 15/45. The table here
uses 10/50, which needs 6 people per position instead of 4. Check this row first.

| Item | Checked by | Date | Result |
| --- | --- | --- | --- |
| Category bounds (78 / 82 / 85 / 88 / 90 °F) | | | |
| Work/rest, categories 1 to 5 | | | |
| Water, categories 1 to 5 | | | |
| MOPP 4 adjustments (10 / 20 °F) | | | |
| Body armor adjustment (5 °F, humid) | | | |
| Hourly and daily fluid limits | | | |
| Korean stage thresholds | | | |

## Roadmap

1. Table logic and tests (this step)
2. Crew rotation planner and timers (first version included)
3. Core temperature model based on the Heat Strain Decision Aid

## Sources

* TB MED 507, Heat Stress Control and Heat Casualty Management (2022),
  [GovInfo](https://www.govinfo.gov/content/pkg/GOVPUB-D101-PURL-gpo216616/pdf/GOVPUB-D101-PURL-gpo216616.pdf)
  and [Army Publishing Directorate](https://armypubs.army.mil/epubs/DR_pubs/DR_a/ARN43608-TB_MED_507-001-WEB-2.pdf)
* [Munhwa Ilbo citing 국방일보 on the 29.5 and 32 thresholds](https://www.munhwa.com/article/11608140)
