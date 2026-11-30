# Source Tracking Simulator

Estimates where a chemical release came from, using detector reports and the
weather. You enter what each detector reported and where it is. The page shows
the most likely source, a search area that should hold the source 9 times in 10,
the likely release rate, where the next report would help most, and where the
air downwind is likely above a hazard level.

The goal is a practical decision support tool that runs on real terrain and real
weather. It is not there yet. See [ROADMAP.md](ROADMAP.md) for the steps and the
validation it must pass first.

> **Prototype, not yet validated.** Today it assumes flat ground, one steady wind
> and one continuous release. Do not base real decisions on it. Real incidents
> follow unit doctrine and approved systems.

## Ground rules

* Public data only. Public formulas, public elevation and weather data, and
  public field trial data for validation.
* Never put real unit names, locations, detector positions, report formats or
  procedures in this repo, the hosted page or any chat. An operational setup
  with real locations belongs offline, outside this repo, and only after review
  through the chain of command.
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

The blue box above the map always says what the reports show so far and what to
do next.

**Incident mode** (the default) is for entering reports.

1. Choose the report type. *Alarm or no alarm* is a yes or no at the alarm level
   set under Advanced settings. *Concentration reading* is an amount in mg per m³.
2. Enter what the detector reported. Tick *Alarm confirmed* when an alarm has
   been checked. That rules out a false alarm, which keeps the search area from
   spreading over the whole map when later reports are quiet.
3. Enter its position in km east and north of the map's bottom left corner, or
   click it on the map. Click a report on the map to remove it.
4. Set the weather at the time of the reports. Wind direction is where the wind
   comes from, so 250 means a wind from the west-southwest. The sky setting
   decides how quickly the cloud spreads sideways.
5. Read the result. The blue shading is where the source could be, darker is
   more likely. The solid outline holds half the chance and the dashed outline
   holds 9 chances in 10. The X is the most likely source.
6. To decide where the next report should come from, look at the dashed rings.
   **Fill in the top suggestion** puts the best one into the position boxes.
7. Tick **Downwind hazard** to shade where the air is likely above a hazard level,
   given everything still uncertain about the source.

**Test mode** hides a release on the map and simulates every report from it, so
the method can be checked against a known answer. It opens with one confirmed
alarm inside the true cloud. Add detectors by clicking or with the top
suggestion, then **Reveal true source** to see the true source, its true cloud
and how far off the estimate was.

**Map area** sets the map size (4, 8 or 16 km across) and, optionally, where on
Earth it is. With a centre latitude and longitude set, reports can be entered and
read in latitude and longitude, and the result shows the most likely source in
both. Load an elevation file to draw shaded relief and read the elevation under
the pointer. Moving or resizing the map keeps entered reports at the same place on
the ground.

The elevation is for reference only so far. The plume model still assumes flat
ground until the terrain-following wind is added (ROADMAP.md, step 2).

**Getting elevation data.** The page reads GeoTIFF and ESRI ASCII grid files in
latitude and longitude (EPSG:4326), one band, uncompressed, LZW or Deflate. That
covers the Copernicus DEM GLO-30 tiles, which are free and 30 m resolution. They
can be downloaded after a free registration from the Copernicus Data Space
Ecosystem, or through OpenTopography. Each tile covers one degree by one degree,
so pick the tile that contains the area. Files in a projected system, such as UTM
or the Korea 2000 grids, are refused with a message. Convert them first with
GDAL, for example `gdalwarp -t_srs EPSG:4326 in.tif out.tif`. Use public data
only (see Ground rules).

**Advanced settings** holds air stability, city or open ground, how much to trust
the wind report, the assumed release height and the alarm level.

## How it works

| File | What it is |
| --- | --- |
| `index.html` | The page. Canvas map, controls and report table |
| `terrain.js` | Elevation reader (GeoTIFF, ASCII grid), local map frame, shaded relief |
| `plume-core.js` | Plume model, report likelihoods, grid inference, next detector hint, hazard sampling |
| `test/plume-core.test.js` | Tests, including calibration and hint checks |
| `test/terrain.test.js` | Elevation reader tests against synthetic GeoTIFF files in several encodings |
| `test/fixtures/` | The synthetic test files and how they were made |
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

**Calibration on simulated data.** Over 30 random simulated scenarios with 10 scattered detectors, the 90%
area held the true source 28 times (93%). The test suite repeats this with 20
scenarios and fails below 75%. This checks the method against its own model only. Real field data is the next test (see ROADMAP.md).

**First alarm.** In test mode the first report of each scenario is placed where the real plume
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
| GeoTIFF reader | Synthetic files from tifffile (none, Deflate with float predictor, LZW with integer predictor, big endian, tiled, pixel is point) | 2026‑11‑30 | Every value matches |
| GeoTIFF reader on a GDAL COG | A 2400 × 2000 Cloud Optimized GeoTIFF written by GDAL like the Copernicus tiles (Deflate, float predictor, 1024 tiles, overviews) | 2026‑11‑30 | Sum, peak and bounds match exactly, read in about 0.5 s |
| Local map frame | One degree of latitude 111.2 km, longitude scaled by cos(latitude) | 2026‑11‑30 | Unit test |

## Limits

* Flat ground in the model. Terrain can be loaded and shown, but hills and valleys
  do not steer the plume yet.
* Steady state. No puffs, no wind shifts, no travel time.
* One source, no deposition, no decay, no dense gas behaviour.
* Briggs curves are fitted for 100 m to 10 km. Closer than 100 m the model
  extrapolates.

## Roadmap

See [ROADMAP.md](ROADMAP.md).

## Sources

* Hanna, S. R., Briggs, G. A. and Hosker, R. P. (1982). *Handbook on Atmospheric
  Diffusion*. DOE/TIC‑11223, U.S. Department of Energy.
  [OSTI record](https://www.osti.gov/biblio/5591108)
* NOAA Office of Response and Restoration, [ALOHA](https://response.restoration.noaa.gov/aloha),
  the free forward model used by emergency responders
* Lawrence Livermore National Laboratory report on probabilistic source term
  estimation from field measurements with Markov chain Monte Carlo,
  [OSTI 908126](https://www.osti.gov/servlets/purl/908126)
* Hutchinson, M., Oh, H. and Chen, W.‑H. (2017). A review of source term
  estimation methods for atmospheric dispersion events. *Information Fusion* 36,
  130 to 148. [Author copy](https://udrc.eng.ed.ac.uk/sites/udrc.eng.ed.ac.uk/files/attachments/freestyle-page/20170118/WP2_Runxiao_ESV2015.PDF)
