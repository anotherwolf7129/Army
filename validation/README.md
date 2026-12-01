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
* In light, shifting wind under 2 m/s the estimate was wrong and confidently so.
  Meander and a wider direction spread made it far more honest (see Light wind
  below) but it is still rough, and the page warns when the wind is that light.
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

## Cloud width and depth, and the ground type

The field data can say how wide and how deep the cloud really was. On each arc
where the whole cloud was caught (its centre between 20° and 70° and both ends
below a tenth of the peak), the spread of concentration across the arc gives the
width σy, and the total amount crossing the arc gives the product of transport
speed and depth, u σz, since for a release at the ground the crosswind
integrated concentration is √(2/π) Q / (u σz). Wind 2 m/s or more, 140 arcs,
stability by EPA's SRDT method:

| Distance | Width, measured ÷ open country curve | Depth, measured ÷ open country curve | Width ÷ rough ground curve | Depth ÷ rough ground curve |
| --- | --- | --- | --- | --- |
| 200 m | 2.2 | 1.3 | 1.1 | 0.5 |
| 400 m | 1.8 | 1.5 | 0.9 | 0.6 |
| 800 m | 1.8 | 3.1 | 1.0 | 1.2 |
| 1600 m | 1.6 | 5.4 | 0.9 | 1.9 |
| 3200 m | 1.2 | 5.0 | 0.8 | 1.2 |

The clouds were wider than the open country curves allow, as Finn and colleagues
found (2016, J. Appl. Meteor. Climatol. 55, 1305, doi:10.1175/JAMC-D-15-0283.1),
and far deeper beyond a kilometre. The pattern holds in every test day. The open
country curves come from Project Prairie Grass, over smooth grass and mostly
within 800 m. Briggs's rough ground curves (fitted to St. Louis, Hanna, Briggs
and Hosker 1982, Table 4.5) match width within about 20% and depth within a
factor of two at every distance. The sagebrush here is far rougher than prairie
grass, and so is most of Korea: hills, forest and towns.

The page now uses the rough ground curves unless the ground is set to smooth.
With them, wind 2 m/s or more, model error 0.7:

| Reports | Stability | Peak, model ÷ measured | Median miss | 90th percentile miss | 90% area held source | Median 90% area | Rate, estimate ÷ true |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 8 readings | SRDT | 0.94 | 157 m | 679 m | 90% | 0.40 km² | 0.88 |
| 8 alarms | SRDT | | 229 m | 679 m | 96% | 4.3 km² | 3.7 |
| Every sampler | SRDT | | 112 m | 285 m | 92% | 0.25 km² | 0.58 |
| 8 readings | Turner, clear sky | 0.84 | 142 m | 505 m | 91% | 0.39 km² | 0.91 |

Against the open country curves with the same stability, the median miss with 8
readings fell from 325 m to 157 m, and the 90% area went from too confident (75%)
to about right (90%). Per test day the miss with 8 readings fell in each steady
wind test (565 to 231, 229 to 188, 406 to 142, 229 to 80 m). Both curve sets are
published and the choice between them was made on this data, so the next field
site is the real test. Light wind (test 1) still fails. Full numbers:
`results-ground.json`.

## Light wind

Under 2 m/s there is hardly a downwind. Two things go wrong. The tracer wanders
around the source instead of following a straight plume, and the reported wind
direction is unreliable: in every light wind period of test 1 the tower wind
pointed 100 degrees or more away from where the tracer went.

The page now handles both, below 2 m/s only.

* **Meander.** Following AERMOD, the US EPA regulatory model (Cimorelli et al.
  2005, and the EPA white paper on low wind options), the usual plume is blended
  with a "random" plume spread evenly around the source. The random share is
  2σv² / (2σv² + u²), with u the mean wind and σv the crosswind gustiness, taken
  as 0.5 m/s (Hanna 1990, and AERMOD's LOWWIND1 minimum). The random plume is
  kept to the downwind half circle, as in AERMOD's LOWWIND3 option, so a
  confirmed alarm still says something about where the source is not.
* **Direction spread.** The wind direction uncertainty widens from 10 degrees at
  2 m/s to 90 degrees at 0.4 m/s and below, and the search uses 13 direction
  steps instead of 7 when the spread is over 20 degrees.

Rough ground, SRDT stability, wind under 2 m/s (28 eight-detector draws):

| Setting | 8 readings, median miss | 90% region holds the source | 8 alarms, median miss | 90% region holds the source |
|---|---|---|---|---|
| Neither (before) | 3381 m | 7% | 1921 m | 0% |
| Wider direction only | 2967 m | 29% | 1909 m | 21% |
| Meander only | 1792 m | 18% | 1291 m | 25% |
| Both (now) | 1324 m | 46% | 1383 m | 64% |

The price is a larger search area (median 16.5 km² for readings and 30 km² for
alarms), which is the honest answer when the wind gives so little to go on.
Light wind is still far from good. The most likely source is over a kilometre
off and the 90% region holds it only half the time, so the page keeps its warning.

The meander was also tried at every wind speed. At 2 m/s and above it doubled
the alarm search area (4.3 to 8.7 km²) without catching any more sources, so it
is used only in light wind. Results for 2 m/s and above are unchanged. Full
numbers: `results-lightwind.json`.

## Release timing

Real releases start and often stop: a shell, a sprayer pass, a valve that is
shut. Reports then come in over time, and a detector that reads nothing may
not have been reached yet, or may already have been passed.

**Method.** A release running from a start time to an end time reaches a
point after the travel time. The share of the steady concentration present at
the report's time follows Palazzi et al. (1982, Atmospheric Environment 16,
2785): the difference of two normal distribution functions, which is 1 inside
a long release and a Gaussian puff for a short one. The spread in arrival time
combines the along-wind spread of the cloud (taken equal to the crosswind
spread, as puff models usually assume) with a 25% error in travel time from
the wind speed. The 25% is an assumption, not measured. The start is left
unknown over a window ending at the first alarm (8 steps), and the length is
left unknown among 1, 5 and 20 minutes and still going, so the reports decide.

The extra unknowns made the search about 20 times larger. Each report's
likelihood is now read from a table instead of computed, which made a steady
run about six times faster (about 0.1 s on a laptop) and a timed run take
about 2 s.

**Simulated check** (`timing.mjs`, `results-timing.json`). No public trial
with short releases and timed detector reports has been loaded yet, so the
truth comes from the model itself. That tests the method, not the physics.
Wind 3 m/s, 30 cases each, eight detectors.

| Situation | Steady model: 90% area holds the source | With timing |
|---|---|---|
| Early: reports within 2 minutes of the first alarm | 97 to 100% | 97 to 100% |
| Late, after a 1 or 5 minute burst: reports 10 to 30 minutes on | 80 to 100% | 97 to 100% |
| Late, after a 20 minute release | 47 to 70% | 93% |
| Late, leak still going | 97 to 100% | 93 to 97% |

After a 1 minute burst, the steady model's search area for readings was about
50 km², because it took the empty readings along the cloud's old path as
evidence against the source. With timing it was about 11 km² and the median
miss halved (524 m to 253 m). Early in an incident timing makes little
difference, since few reports have had time to be wrong.

Whether the release is still going at the last report is only stated when the
chance is above 80% or below 20%. Early on it never was, which is right: two
minutes of reports cannot tell a 20 minute release from an endless one. Later
it was stated in 27 to 100% of cases and wrong in at most 3%. The start range
held the true start in 70 to 100% of cases, lowest for a leak still going,
where the reports only say it started some time before.

**Telling a leak from a burst matters.** Told it was a 1 minute burst when it
was really a leak still going, the estimate missed by about 3 km and the 90%
area almost never held the source. Leaving the length unknown avoided that,
which is why the page leaves it unknown unless the user chooses otherwise.

**Project Sagebrush.** Its releases ran steadily for hours and every bag in a
period was sampled at the same time, so timing has nothing to find there. With
timing forced on anyway (`--timing on`, start and length unknown, start window
long enough for the cloud to cross the map), wind of 2 m/s or more was
unchanged: 8 readings 157 m median miss with 89% coverage (157 m, 90% without),
8 alarms 229 m with 95% (229 m, 96%). In light wind it was worse: for 8
readings the search area doubled (16.5 to 30.8 km²) and the median miss went
from 1.3 to 3.0 km, with coverage about the same (46% to 43%). Times that all
fall together add freedom and no information. So when the length is left
unknown, the page uses timing only once the reports span at least 5 minutes,
and says so. That also means the early situation above runs as steady on the
page. Full numbers: `results-timing-sagebrush.json`.

The start window is by default long enough for the cloud to cross the map
diagonally at the wind speed, and never under an hour. A fixed hour was tried
first and ruled out distant sources in light wind, where the cloud needs most
of an hour to cross 3 km.

## Run it

```sh
npm run validate            # full run, several minutes
npm run validate -- --quick # coarser grid, one draw, about 1.5 minutes
node validation/sagebrush.mjs --stability solar --model-error 1.0 --json out.json
node validation/sagebrush.mjs --stability srdt   # or turner, sigma, all
node validation/sagebrush.mjs --stability srdt --ground urban   # rough ground curves, as the page now uses
node validation/sagebrush.mjs --stability srdt --ground urban --meander off --dir fixed   # light wind handling off
node validation/sagebrush.mjs --stability srdt --ground urban --timing on   # start and length unknown
node validation/timing.mjs --cases 30 --json out.json   # simulated timing check, about 15 minutes
```

`--meander auto` (default) uses it below 2 m/s, `on` at every speed. `--dir light`
(default) widens the direction spread in light wind, `fixed` keeps 10 degrees.

`npm test` includes a fast check that the data file loads and is unchanged.
