# Source Tracking Simulator

A browser training toy. A hidden chemical release sits somewhere on an 8 × 8 km
map and one detector has just alarmed. You place more detectors, each one sends
back a report, and the map shows where the release most likely came from, how big
the search area is and how strong the release probably was. A hint shows where
the next detector would help most.

> **This is a training toy with synthetic data.** It assumes flat ground, steady
> wind and one continuous release at ground level. It must never guide a real
> incident. Real hazard prediction follows unit doctrine and its approved tools.

## Ground rules

* Synthetic scenarios only. The map is an abstract grid in metres.
* Never enter real unit names, locations, detector positions, report formats or
  procedures in the page, this repo or any chat.
* No network, no accounts, no storage. Everything runs in the page.

## Running

**Quickest: on your own computer.** Download the repo (Code, then Download ZIP),
unzip it and double click `index.html`. It opens in your browser with nothing to
install. This also works on a phone if you open the file from a files app.

**In GitHub Codespaces.** Create a new codespace on `main`. The repo has no dev
container setup on purpose, so GitHub uses its default environment, which is
already prepared and starts quickly. When the terminal appears, run

```sh
npm start
```

A pop-up offers to open port 8000. Click **Open in Browser**. If you miss it,
open the **Ports** tab and click the globe icon next to port 8000. Press Ctrl+C in
the terminal to stop it. A codespace made before this change keeps its old setup,
so delete it and make a new one.

**With Node installed.** Run `npm start` and open http://localhost:8000.

**Tests.**

```sh
npm test
```

They also run in GitHub Actions on every push.

## Using it

The blue box above the map always says what just happened and what to do next.

1. **The first alarm.** A detector near the hidden leak has gone off (red dot).
   The leak must be upwind of it.
2. **The blue shading** is where the leak could be. Darker blue means more likely.
   The solid outline holds half the chance and the dashed outline holds 9 in 10.
   The area inside the dashed outline is your **search area**.
3. **Place detectors.** Click the map, or press **Place detector at best ring**.
   Dashed rings mark the three spots that would shrink the search area the most.
   Red dots alarmed, white dots stayed quiet. Click a detector to remove it.
4. **Win.** Get the search area under 1 km² with as few detectors as you can.
5. **Reveal answer** shows the real leak (star), its real cloud (orange line) and
   how far your best guess (X) was.

**What detectors report.** *Alarm or no alarm* works like a smoke alarm and only
says yes or no. *Exact reading* gives the amount of chemical in the air in mg per
m³, which finds the leak much faster.

**Weather.** Wind direction is where the wind comes from, so 250 means a wind
from the west-southwest blowing toward the east-northeast. The sky setting decides
how quickly the cloud spreads sideways. Sunny days spread it wide, clear nights
keep it narrow.

**Advanced settings** holds air stability, city or open ground, how much to trust
the wind report, the hidden leak's size and height, the alarm level, typing in
your own reports, random detectors and the danger zone shading.

Changing the weather or the release rate replays the simulated reports from the
same hidden release, so the reports always match the controls.

## How it works

| File | What it is |
| --- | --- |
| `index.html` | The page. Canvas map, controls and report table |
| `plume-core.js` | Plume model, report likelihoods, grid inference, next detector hint, hazard sampling |
| `test/plume-core.test.js` | Tests, including calibration and hint checks |
| `scripts/serve.js` | Tiny preview server for `npm start`, no dependencies |

**Forward model.** A steady Gaussian plume with full ground reflection.

```
C(x, y) = Q / (π u σy σz) · exp(−y² / 2σy²) · exp(−H² / 2σz²)
```

`x` is distance downwind, `y` is distance across the wind, `u` is wind speed and
`H` is release height. Plume width `σy` and depth `σz` grow with `x` following
Briggs (1973), with separate open country and urban curves for each Pasquill
stability class. Split classes such as B‑C average the two neighbours. Wind
below 1 m/s is raised to 1 m/s because the model has no meaning in calm air.

**Inference.** Every 125 m cell is tried as the source, with 30 release rates on
a log scale from 0.1 to 10,000 g/s and 7 wind directions spread across ±2σ of the
reported wind. Each combination is scored by how well its predicted
concentrations match the reports.

* A reading is compared on a log scale, so being off by a factor of two costs the
  same at any concentration.
* A detect / clear report uses the chance that a detector alarms given the true
  concentration, with a 2% false alarm rate and a 5% miss rate.
* The scoring adds a model error of about a factor of two on top of detector
  noise. Without it the grid and the plume model's own error made the answer
  overconfident and the true source fell outside the 90% area.

The scores are turned into probabilities. The map shows the total for each cell,
and the release rate panel shows the median and 5 to 95% range.

**Calibration.** Over 30 random scenarios with 10 scattered detectors, the 90%
area held the true source 28 times (93%). The test suite repeats this with 20
scenarios and fails below 75%.

**First alarm.** The first report of each scenario is placed where the real plume
reads at least three times the alarm level, and it is treated as confirmed, so it
cannot be a false alarm. Without that, a run of clear reports let the model
explain everything as two false alarms plus a tiny release anywhere on the map,
and the search area spread over most of it.

**Next detector hint.** About 120 likely source locations are drawn from the
current answer, each with 8 draws of release rate and wind error. For every spot
on a 24 × 24 grid the hint works out the chance of each possible report there.
Detect / clear has two outcomes. Readings are grouped into ten bands from 0.003
to 30 mg/m³. The score is the expected information about the source location,
in bits.

```
info = H(report) − average over locations of H(report | location)
```

Release rate and wind error are averaged out inside each location, so a spot
that would only pin down the rate scores low. The three best spots are shown at
least 1 km apart and never on top of an existing detector.

**Does the hint help?** Fourteen random scenarios started from the first alarm
and two random detectors, then added six more either at random or at Try 1.

| Reports | Placement | Median 90% area | Median miss | Truth inside 90% area |
| --- | --- | --- | --- | --- |
| Detect / clear | Random | 8.2 km² | 1,076 m | 14 of 14 |
| Detect / clear | Hint | 2.8 km² | 633 m | 13 of 14 |
| Reading | Random | 7.0 km² | 1,442 m | 14 of 14 |
| Reading | Hint | 0.3 km² | 148 m | 11 of 14 |

With readings the hint pins the source to a few hundred metres, but the 90% area
then holds the truth slightly less often than 90%. The tests check that the hint
beats random placement for both report types.

**Hazard area.** 160 sources are drawn from the answer, each with its own rate and
wind direction. A cell is shaded where at least 10% of those plumes pass the
hazard level.

## Verification log

| Item | Checked against | Date | Result |
| --- | --- | --- | --- |
| Briggs open country σy, σz (A to F) | Hanna, Briggs and Hosker (1982), Table 4.5 | 2026‑11‑30 | Match |
| Briggs urban σy, σz (A‑B, C, D) | Same table | 2026‑11‑30 | Match |
| Briggs urban σz for E‑F | Same table | 2026‑11‑30 | Open. Code uses 0.08x(1 + 0.0015x)^−½. The scanned text could also read 0.00015. Check the printed page. |
| Pasquill class from wind, sun and cloud | Same handbook, Table 4.1 | 2026‑11‑30 | Match for all legible cells |
| Night with wind under 2 m/s | Same table | 2026‑11‑30 | Blank in the source. Code assumes F and the page says so. |
| Plume equation | Standard ground reflected form | 2026‑11‑30 | Unit test against hand calculation |

## Limits

* Flat ground. Hills and valleys steer real plumes, and ALOHA has the same gap.
* Steady state. No puffs, no wind shifts, no travel time.
* One source, no deposition, no decay, no dense gas behaviour.
* Briggs curves are fitted for 100 m to 10 km. Closer than 100 m the model
  extrapolates.

## Roadmap

1. Terrain from a public elevation model, starting with valley channelling
2. Puff releases and report times, so the answer narrows as reports arrive
3. A scored challenge mode that hides the hint and compares your placements with
   it afterwards
4. Port `plume-core.js` to Swift for an offline iPhone version

## Sources

* Hanna, S. R., Briggs, G. A. and Hosker, R. P. (1982). *Handbook on Atmospheric
  Diffusion*. DOE/TIC‑11223, U.S. Department of Energy.
  [OSTI record](https://www.osti.gov/biblio/5591108)
* NOAA Office of Response and Restoration, [ALOHA](https://response.restoration.noaa.gov/aloha),
  the free forward model this toy is not trying to replace
* Lawrence Livermore National Laboratory report on probabilistic source term
  estimation from field measurements with Markov chain Monte Carlo,
  [OSTI 908126](https://www.osti.gov/servlets/purl/908126)
* Hutchinson, M., Oh, H. and Chen, W.‑H. (2017). A review of source term
  estimation methods for atmospheric dispersion events. *Information Fusion* 36,
  130 to 148. [Author copy](https://udrc.eng.ed.ac.uk/sites/udrc.eng.ed.ac.uk/files/attachments/freestyle-page/20170118/WP2_Runxiao_ESV2015.PDF)
