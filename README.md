# Army Tools

Small offline tools for CBRN training and planning. Every tool runs on public
formulas and published tables, and none of them holds unit data.

| Tool | What it does | Runs on | Status |
| --- | --- | --- | --- |
| [Heat stress planner](#1-보호의-열-스트레스-플래너-heat-stress-planner-for-protective-gear) | Work/rest cycles, water and crew rotation for work in protective gear, from WBGT and MOPP level | iPhone (Swift) | Prototype awaiting medical review |
| [Source tracking simulator](plume/README.md) | Place detectors on a map, estimate where a hidden chemical release came from, and get hints for where to look next | Any browser | Training toy, synthetic data only |

## Shared rules

* Public sources only. Every number traces back to a cited manual or handbook.
* Never put unit names, locations, rosters, equipment counts, report formats or
  photos in these tools, this repo or any chat.
* No network, no accounts. Nothing leaves the device.
* Official guidance always wins. These tools support training and planning and
  never replace doctrine, medical staff or approved systems.

## Tests

```sh
swift test                             # heat planner core
node --test plume/plume-core.test.js   # source tracking simulator
```

Both run in GitHub Actions on every push.

---

## 1. 보호의 열 스트레스 플래너 (Heat Stress Planner for Protective Gear)

An offline iPhone tool for 간부 and the 지휘통제실. It takes the 온도지수 (WBGT, °C),
the MOPP level and the work intensity, then adds the clothing adjustment from the
US Army heat manual (TB MED 507). It shows the adjusted stage, the work/rest cycle,
water per hour and the crew needed to keep each decon station staffed.

> **This is an unverified prototype.** The MND 혹서기 교육지침 always overrides it.
> Medical staff and the 보안담당관 must review it before it guides any real decision.

### Ground rules

* The app holds formulas and public tables only. Never put unit names, locations,
  rosters, equipment counts or photos in the app, this repo or any chat.
* Station names in the rotation planner are generic labels ("Station 1").
* No network, no camera, no accounts. Nothing leaves the phone.

### Layout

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

### Running

```sh
swift test                       # core logic and tests
brew install xcodegen            # once
cd App && xcodegen && open HeatPlanner.xcodeproj
```

In GitHub Codespaces, the dev container in `.devcontainer/` comes with Swift,
so `swift test` works in a new codespace with no setup.

To install on your own iPhone, pick your device in Xcode and sign with a free
personal team.

### How the numbers work

1. Convert the reading to °F and add the clothing adjustment.
   MOPP 4 adds 10 °F (about 5.6 °C) for easy work and 20 °F (about 11.1 °C) for
   moderate or heavy work (Table 3–2, note 7).
2. Look up the heat category (1 to 5) and read the work/rest cycle and water rate
   for easy, moderate, heavy or very heavy work (Table 3–2).
3. Cap water at 1.5 qt (about 1.4 L) per hour. Report how many hours the table
   rate can continue before the 12 qt (about 11.4 L) daily limit.
4. Map both the raw and adjusted readings onto the Korean five stage scale.
5. Crew per position is `ceil((work + rest) / work)`. A 15/45 cycle needs 4 people
   and a 10/50 cycle needs 6.

Design choices that medical staff should confirm:

* **MOPP 1 to 3** has no published adjustment. The default applies the MOPP 4 value
  and shows a warning. This can be switched to no adjustment.
* **Very heavy work in MOPP 4** is not named in note 7. The default applies the
  20 °F value and shows a warning.
* **Body armor** has no adjustment. The 2003 edition added 5 °F in humid weather.
  The 2022 edition dropped that rule and says ballistic protection adds minimally
  to heat strain apart from its weight (Appendix B, paragraph B–3f).
* **Korean stage thresholds** default to 26.5 / 29.5 / 31.0 / 32.0 °C. Public
  reporting confirms only 29.5 (조정) and 32 (중지). The other two come from the
  earlier four level rule. Units should confirm them against the guideline they
  received.

### Verification log

`TBMed507.verified` is `false`, and the app shows a red banner, until medical
staff confirm the check below.

On 2026‑10‑04 every value in `TBMed507.swift` was compared with Table 3–2 (page 18)
of the 12 April 2022 PDF. The earlier values turned out to come from Table 3–1 of
the superseded 7 March 2003 edition. The 2022 table differs in these ways, and the
code now follows it:

* A fourth column, very heavy work (800 W), was added. Hard work (600 W) is now
  called heavy work.
* Heavy work in category 5 is 15/45 (4 people per position), not 10/50.
  This settles the open question from the planning note. 10/50 is now the
  very heavy work value in categories 3 to 5.
* Easy work in category 5 is no limit, not 50/10.
* Moderate work is no limit in categories 2 and 3 (was 50/10 and 40/20) and
  50/10 in category 4 (was 30/30).
* The body armor adjustment is gone.

| Item | Checked by | Date | Result |
| --- | --- | --- | --- |
| Category bounds (78 / 82 / 85 / 88 / 90 °F) | Claude Code, against the PDF | 2026‑10‑04 | Match |
| Work/rest, categories 1 to 5 | Claude Code, against the PDF | 2026‑10‑04 | Replaced with 2022 values |
| Water, categories 1 to 5 | Claude Code, against the PDF | 2026‑10‑04 | Replaced with 2022 values |
| MOPP 4 adjustments (10 / 20 °F) | Claude Code, against the PDF | 2026‑10‑04 | Match (note 7) |
| Body armor adjustment | Claude Code, against the PDF | 2026‑10‑04 | Not in 2022 edition, removed |
| Hourly and daily fluid limits (1½ / 12 qt) | Claude Code, against the PDF | 2026‑10‑04 | Match (notes 5 and 6) |
| Korean stage thresholds | | | Not in TB MED 507 |
| Medical staff sign off | | | |

### Roadmap

1. Table logic and tests (this step)
2. Crew rotation planner and timers (first version included)
3. Core temperature model based on the Heat Strain Decision Aid

### Sources

* TB MED 507, Heat Stress Control and Heat Casualty Management (12 April 2022),
  [GovInfo](https://www.govinfo.gov/content/pkg/GOVPUB-D101-PURL-gpo216616/pdf/GOVPUB-D101-PURL-gpo216616.pdf)
  and [Army Publishing Directorate](https://armypubs.army.mil/epubs/DR_pubs/DR_a/ARN43608-TB_MED_507-001-WEB-2.pdf)
* [Munhwa Ilbo citing 국방일보 on the 29.5 and 32 thresholds](https://www.munhwa.com/article/11608140)
