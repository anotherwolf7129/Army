# Source Tracking Simulator

Part of [Army Tools](../README.md).

A browser training toy. A hidden chemical release sits somewhere on an 8 × 8 km
map. You place detectors, each one sends back a report, and the map shows where
the release most likely came from, how big the search area is and how strong the
release probably was.

> **This is a training toy with synthetic data.** It assumes flat ground, steady
> wind and one continuous release at ground level. It must never guide a real
> incident. Real hazard prediction follows unit doctrine and its approved tools.

## Ground rules

* Synthetic scenarios only. The map is an abstract grid in metres.
* Never enter real unit names, locations, detector positions, report formats or
  procedures in the page, this repo or any chat.
* No network, no accounts, no storage. Everything runs in the page.

## Running

Open `plume/index.html` in any browser. It works straight from the file, so no
server or build step is needed.

```sh
node --test plume/plume-core.test.js   # model and inference tests
```

## Using it

1. Set the weather report. Stability follows from wind speed and sky by default.
2. Pick the report type. **Detect / clear** is a yes or no at the alarm level.
   **Reading** is a concentration in mg/m³.
3. Click the map to place detectors, or drop six at random. Click a detector to
   remove it. Switch to **I enter it** to type in your own reports.
4. Read the result. Solid and dashed lines enclose 50% and 90% of the
   probability. The cross is the single most likely cell.
5. Press **Reveal truth** to see the real source, its plume at the alarm level and
   how far off the estimate was.
6. Turn on **Downwind hazard area** to see where the concentration likely passes
   the hazard level, given everything still uncertain about the source.

Changing the weather or the release rate replays the simulated reports from the
same hidden release, so the reports always match the controls.

## How it works

| File | What it is |
| --- | --- |
| `plume-core.js` | Plume model, report likelihoods, grid inference, hazard sampling |
| `plume-core.test.js` | Tests, including a calibration check |
| `index.html` | The page. Canvas map, controls and report table |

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
3. Suggest where the next detector would shrink the search area the most
4. Port `plume-core.js` to Swift next to `HeatCore` for an offline iPhone screen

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
