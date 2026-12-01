# Roadmap

The aim is a practical tool that helps estimate where a chemical release came
from when one really happens, using real terrain and real weather. Each step
below ends with a check. Nothing is called practical until it passes step 5.

## Where it stands

* Steady Gaussian plume, driven by one typed wind or by winds from several
  weather stations spread over the map (step 3, started).
* Real map location, latitude and longitude entry, and elevation loading with
  shaded relief (step 1).
* A terrain-following wind and plumes that follow it (step 2, simplified).
* Grid Bayesian estimate of source position, release rate and wind error.
* Incident mode for entering reports, test mode for checking against a hidden
  release, a next detector suggestion and a downwind hazard area.
* Scored against real tracer data from Project Sagebrush Phase 1 (step 5, first
  site). Good in steady wind, not yet good enough to drop the warning.

## 1. Real terrain (done, display only)

Replace the abstract 8 × 8 km grid with a real elevation map. The planned source
is the Copernicus DEM GLO-30, a free 30 m global elevation model that covers
Korea. It is a surface model, so it includes buildings and trees.

* Load a small elevation tile for a chosen area into the page, offline. Done,
  GeoTIFF and ASCII grid in latitude and longitude.
* Load elevation automatically on the blog: Copernicus GLO-30 through a relay,
  averaged to about 90 m, only the 1° square sent. Done.
* Show terrain shading under the estimate. Done.
* Positions in real coordinates instead of km from a corner. Done for latitude
  and longitude. Military grid reference (MGRS) entry is still to come.

**Check.** Passed on synthetic files in six encodings and on a GDAL Cloud
Optimized GeoTIFF built like the Copernicus tiles. Still to do: spot check a few
points of a real Copernicus tile against another viewer.

## 2. Wind that follows the terrain (done, simplified)

A single straight wind cannot describe valleys and ridges. Build a wind field
that bends around terrain while conserving mass, the approach used by the US
Forest Service model WindNinja. Then carry the release along that field instead
of in a straight line, and work backwards from each detector through the same
field so the estimate stays fast on real maps.

Done as a single mass-consistent layer with a flat top at the lowest ground plus a
mixing depth, solved by conjugate gradients. Plumes follow streamlines.

**Check.** Passed: on flat ground the wind and the plumes are unchanged to machine
precision, mass is conserved to 10⁻⁵, a shallow layer goes round a hill and turns
along a valley while a deep one goes over, and the 90% area kept its calibration
over two synthetic terrains (93 of 96 runs). Still to do: compare the wind with
measured wind over real terrain, which needs field data, and consider a second
layer or slope winds for calm nights.

## 3. Real weather (started)

Start the wind field from real observations instead of one typed wind. The Korea
Meteorological Administration publishes automatic weather station (AWS) and
synoptic (ASOS) data, including wind, on its data portal and through the KMA API
Hub. Several nearby stations give the wind field far more to work with than one
report.

* Load station files and use several stations across the map. Done: CSV or text
  in UTF-8 or EUC-KR, Korean or English headers, a station list with relocation
  history, a time window, inverse distance spreading, then the terrain wind.
* Keep a manual entry fallback for when there is no network. Done: typed wind
  stays, and files work offline.
* Fetch station data directly through the KMA API Hub. Done on the blog: the
  browser cannot call the API Hub (no CORS), so a small relay on the blog site
  (`app/api/kma/route.ts` in the website repo) fetches all AWS minute winds and
  the station list for a chosen time, with the key kept on the server. The map
  position is never sent. Run locally, the page has no relay and uses files.
* Show station height and let the user leave a station out. Done, after the
  first real data showed a hilltop station (Namsan, 267 m) bending the whole map.
* Stability from measured sunlight or cloud at the nearest synoptic station.
  Done: EPA's SRDT method by day, Turner's method at night (EPA-454/R-99-005).
  On Sagebrush these standard methods score worse than the earlier sunlight
  thresholds, because they expose the model's tendency to read high near the
  ground (validation/README.md). Next: correct that spread at short range.
  Done: the measured cloud width and depth matched Briggs's rough ground
  curves, not the open country ones. Rough ground is now the default, and with
  it the median miss with 8 readings fell from 325 m to 157 m with the 90% area
  holding the source 90% of the time.

**Check.** Station values in the page match KMA's own records for a past date.
Passed for central Seoul, 30 Nov 2022 09:00 KST: the page's 10 minute wind at
station 108 is 283.5° at 4.07 m/s, KMA's own 10 minute value in the same file is
280.1° at 4.1 m/s, and the synoptic hourly report is 270° at 4.1 m/s. The real API
output is kept unchanged in `test/fixtures/kma/` and checked in the tests.
Still to do: compare the interpolated wind between stations with a station left
out, which says how far the spreading can be trusted.

## 4. Time

Real incidents are often a puff, and reports arrive over time. Model releases
that start and stop, use report times, and estimate when the release happened as
well as where.

**Done in the model, checked only on simulated data.** Reports carry times, and
the start and length of the release are left unknown and worked out with the
source (Palazzi et al. 1982 for a release of finite length). In simulation the
90% area held the source in 93 to 100% of cases, against 47% for the steady
model after a 20 minute release, and the start range held the true start in
70 to 100%. On Project Sagebrush, whose releases ran steadily for hours, timing
left the steady wind results unchanged but widened the light wind ones, so with
the length unknown the page waits until the reports span 5 minutes. See
[validation/README.md](validation/README.md#release-timing).

**Still to do.** A public trial with short releases and detector reports over
time, to test the physics and the 25% travel time error assumed. Readings that
average over a period (bag samplers, some detectors) are treated as a snapshot.

## 5. Validation against real field data (started)

Score the estimate against public tracer trials and publish the location error,
release rate error and how often the 90% area held the true source.

**First site, done.** Project Sagebrush Phase 1 (NOAA, Idaho, 2013): five
continuous SF6 releases on flat desert, sampled every 10 minutes on arcs from
200 m to 3.2 km. Method and full results are in
[validation/README.md](validation/README.md). In wind of 2 m/s or more:

* Eight alarm detectors: median miss 325 m, the 90% area held the source in 94%
  of 196 runs, median area 4 km².
* Eight concentration readings: median miss 229 m, 87% held, 0.55 km².
* Every sampler: median miss 229 m but only 76% held. Too confident.
* The plume model reads about 2.8 times high at the peak for this near ground
  release, with a spread of about a factor of e, wider than the 0.7 assumed.

In wind under 2 m/s the estimate was 2 to 4 km off and confidently wrong.

**Still to do.**

* Warn in the page when the reported wind is under 2 m/s. Done.
* Stop the 90% area shrinking too far with many detectors, for example by
  treating model error as shared between nearby detectors.
* More sites: terrain, night, urban, puffs. Candidates with public data are
  Project Sagebrush Phase 2 (light wind, day and night) and Prairie Grass. The
  FUSION Field Trial 2007, built for source estimation, is only available by
  request from Dugway and is not being pursued.

**Gate.** Until steady and light wind both pass on more than one site, the page
keeps its "not yet validated" warning.

## 6. Field use

* Runs fully offline on a laptop, with saved terrain and manual weather entry.
* Report entry fast enough to use under pressure, with an exportable summary.
* Any real use goes only through the chain of command, after review by CBRN staff
  and the security officer, and alongside the approved systems already in place.
* Real locations and report formats stay out of this public repository.

## Smaller items

* Place search and a background map for people who do not know coordinates.
  Done with OpenStreetMap. VWorld (Korean street and satellite maps, better
  Korean place search) is wired in and waits for a key. Off by default because
  both send the place or area to the service. Still to do: a downloaded map of one
  area for use with no network.

* MGRS coordinates for report entry and display, since that is how positions are
  usually passed in the field.

* Confirm the Briggs urban σz coefficient for E‑F against the printed page of the
  1982 handbook (Table 4.5, page 30). More important now that rough ground is
  the default: it sets the cloud depth on stable nights.
* Move heavy computation into a Web Worker so the page stays responsive. With
  terrain on, an update takes about a second.
* A measured or forecast mixing depth instead of the stability default.
