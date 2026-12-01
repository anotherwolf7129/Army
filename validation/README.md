# Validation against Project Sagebrush Phase 1

This folder scores the simulator against real tracer measurements instead of its
own simulated releases. It is step 5 of the [roadmap](../ROADMAP.md).

## The data

Project Sagebrush Phase 1 was run by the NOAA Air Resources Laboratory Field
Research Division at the Idaho National Laboratory in October 2013. Each of five
afternoon tests released SF6 tracer continuously from 1.5 m above flat, shrub
covered ground at a known rate. Bag samplers 1 m above ground stood on four arcs
around the release, every 3 degrees from 4 to 85 degrees, and each took twelve
consecutive 10 minute samples. Towers on site measured wind, turbulence,
temperature, pressure and sunlight.

| Test | Date | Release rate | Arcs |
| --- | --- | --- | --- |
| 1 | 2 Oct 2013 | 10.18 g/s | 400, 800, 1600, 3200 m |
| 2 | 5 Oct 2013 | 9.99 g/s | 400, 800, 1600, 3200 m |
| 3 | 7 Oct 2013 | 9.93 g/s | 400, 800, 1600, 3200 m |
| 4 | 11 Oct 2013 | 1.04 g/s | 200, 400, 800, 1600 m |
| 5 | 18 Oct 2013 | 1.03 g/s | 200, 400, 800, 1600 m |

`data/psb1.txt` is a compact copy of the parts used here, made from NOAA's raw
archive `sagebrush2013.zip` (bag sampling files and the GRI tower files). It keeps
every ground sampler, every bag, and the tower's 2 m and 10 m wind, wind direction
spread, temperature, solar radiation and pressure averaged over each bag period.
Missing bags (quality flags 3 to 5) are marked `x`. Values flagged as below the
detection or quantitation limit are kept as measured. Its SHA-256 is
`a7c60221db9a72aef738c54c9988beb72e50770fc7167eaeace76248a989b21b`, without the
final newline.

Sources:

* Finn, D., et al., 2015. *Project Sagebrush Phase 1.* NOAA Technical Memorandum
  OAR ARL-268. https://doi.org/10.7289/V5VX0DHV
* Raw data, NOAA ARL DATEM archive:
  https://www.arl.noaa.gov/wp-content/uploads/documents/datem/raw_data/sagebrush2013/sagebrush2013.zip

The data are US government work and are used here with credit to NOAA ARL.

## How it is scored

Each 10 minute bag period is one case, with that period's measured weather. The
SF6 readings have the site background of about 8 pptv taken off and are turned
into mg/m³ at the measured pressure and temperature.

**Forward check.** The known source goes into the plume model and its
predictions are compared with the bags. Two comparisons:

* Point by point, where the bag is at least 20 pptv above background. This mixes
  errors in plume direction with errors in strength.
* Highest bag on each arc against the model's centre line at that distance. This
  tests strength only.

**Backtrack.** The source is hidden and `infer()` is given some of the bags as
reports on a 64 × 64 grid over 8 km, flat ground, wind direction error 10
degrees. The release point sits off the grid lines so the grid cannot land on it.

* `all`: every working sampler reports its concentration, about 110 readings.
* `read8`: one sampler inside the plume and seven others at random, as readings.
  Four random draws per case.
* `alarm8`: the same eight as alarm only detectors set at 50 pptv. The first is a
  confirmed alarm, which is how an incident starts.

Scores are the distance from the most likely cell to the true source, how often
the 90% region contained it, the size of that region, and the estimated release
rate against the true one.

Cases with mean wind under 2 m/s are scored separately. A steady plume is not a
fair description of light, shifting wind, and every one of them is in test 1.

## Results

Stability from the Pasquill table using measured sunlight and the 10 m wind, the
way the page asks for it. Model error at the page default of 0.7. 49 cases with
wind of 2 m/s or more and a bag at least 50 pptv above background, 7 under 2 m/s.

**Forward, wind 2 m/s or more**

| Comparison | Result |
| --- | --- |
| Arc maximum within a factor of two | 39% of 196 arcs |
| Arc maximum, model ÷ measured, geometric mean | 2.8 |
| Arc maximum, spread of ln(model ÷ measured) | 1.0 |
| Point by point within a factor of two | 22% of 3048 bags |
| Measured plume where the model gave under 1% of it | 17% |

**Backtrack, wind 2 m/s or more**

| Reports | Median miss | 90th percentile miss | 90% region held source | Median 90% area | Rate, estimate ÷ true | Rate inside 90% range |
| --- | --- | --- | --- | --- | --- | --- |
| All readings (49) | 229 m | 505 m | 76% | 0.25 km² | 0.43 | 12% |
| 8 readings (196) | 229 m | 854 m | 87% | 0.55 km² | 0.64 | 68% |
| 8 alarms (196) | 325 m | 854 m | 94% | 3.96 km² | 2.56 | 93% |

**Backtrack, wind under 2 m/s.** The answer was 2 to 4 km from the true source
and the 90% region held it in at most 2 of 28 runs, for every report type.

Stability from the wind direction spread instead of the table gave about the same
miss distances and a worse 90% coverage with all readings (59%). Raising the model
error to 1.0 moved the 8 reading coverage from 87% to 92% and barely changed the
all readings case (78%). Full numbers are in `results.json`.

## What this says

* In steady wind of 2 m/s or more, the estimate usually lands within a few hundred
  metres of the real release. With eight detectors the 90% region is about right
  for alarms and a little too tight for readings.
* With many readings the 90% region is too small. The model's errors are shared
  by neighbouring detectors, but the inversion treats each detector's error as
  independent, so more detectors make it more confident than it should be.
* The plume model predicts about 2.8 times the measured peak for this low, near
  ground release, and its spread is a factor of about e (σ of 1.0 in log), wider
  than the 0.7 assumed. The release rate estimate absorbs this, which is why it
  comes out low from readings.
* In light, shifting wind under 2 m/s the estimate is wrong and confidently so.
  The page should warn when the reported wind is that light.
* This is one site: flat desert, afternoon, short range. It says nothing yet
  about terrain, night, cities or puffs. The roadmap gate is not passed.

## Stability methods compared

How fast a cloud spreads depends on the air stability class, and there is more
than one standard way to set it. Wind 2 m/s or more, model error 0.7:

| Stability from | Peak, model ÷ measured | 8 readings: miss, 90% held | 8 alarms: miss, 90% held | All readings: 90% held |
| --- | --- | --- | --- | --- |
| Pasquill table, sunlight thresholds 600 / 300 / 50 W/m² | 2.8 | 229 m, 87% | 325 m, 94% | 76% |
| Wind direction spread (σθ) | 3.5 | 279 m, 83% | 325 m, 92% | 59% |
| Turner's method, clear sky assumed | 4.4 | 325 m, 78% | 331 m, 89% | 49% |
| EPA SRDT from measured sunlight | 4.9 | 325 m, 75% | 331 m, 87% | 47% |

Turner's method and SRDT are the documented methods (US EPA,
EPA-454/R-99-005, section 6.4, Tables 6-4 to 6-7), and they are what the page now
uses with KMA data. On these afternoons they give more stable classes (mostly C
and D) than the first row, whose sunlight thresholds are a common reading of the
Pasquill table but were not taken from a primary source. More stable means a
narrower cloud and higher predicted peaks, and the model already reads high. So
the documented methods score worse here, not because they are wrong but because
they expose the model's own bias: near the ground and within a few kilometres,
the Briggs curves spread this cloud too little. That bias is the next thing to
fix. Full numbers: `results-stability.json`.

## Run it

```sh
npm run validate            # full run, several minutes
npm run validate -- --quick # coarser grid, one draw, about 1.5 minutes
node validation/sagebrush.mjs --stability solar --model-error 1.0 --json out.json
node validation/sagebrush.mjs --stability srdt   # or turner, sigma, all
```

`npm test` includes a fast check that the data file loads and is unchanged.
