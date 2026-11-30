# Roadmap

The aim is a practical tool that helps estimate where a chemical release came
from when one really happens, using real terrain and real weather. Each step
below ends with a check. Nothing is called practical until it passes step 5.

## Where it stands

* Steady Gaussian plume on flat ground, one wind for the whole map.
* Real map location, latitude and longitude entry, and elevation loading with
  shaded relief (step 1).
* A terrain-following wind and plumes that follow it (step 2, simplified).
* Grid Bayesian estimate of source position, release rate and wind error.
* Incident mode for entering reports, test mode for checking against a hidden
  release, a next detector suggestion and a downwind hazard area.
* Calibrated only against its own simulated releases.

## 1. Real terrain (done, display only)

Replace the abstract 8 × 8 km grid with a real elevation map. The planned source
is the Copernicus DEM GLO-30, a free 30 m global elevation model that covers
Korea. It is a surface model, so it includes buildings and trees.

* Load a small elevation tile for a chosen area into the page, offline. Done,
  GeoTIFF and ASCII grid in latitude and longitude.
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

## 3. Real weather

Start the wind field from real observations instead of one typed wind. Korea's
weather agency publishes automatic weather station data, including wind, through
a free API on data.go.kr. Several nearby stations give the wind field far more to
work with than one report.

* Fetch or import station data for the time of the reports.
* Keep a manual entry fallback for when there is no network.

**Check.** Station values in the page match the source data for a past date.

## 4. Time

Real incidents are often a puff, and reports arrive over time. Model releases
that start and stop, use report times, and estimate when the release happened as
well as where.

**Check.** The simulated test mode recovers start time as well as position.

## 5. Validation against real field data

Score the estimate against a public tracer trial built for exactly this problem.
The FUSION Field Trial 2007 (FFT 07), run at Dugway Proving Ground, was designed
to support the development of source term estimation algorithms. Its blind test
cases were used to compare several algorithms. First confirm the data can be
obtained. Publish the location error, release rate error and how often the 90%
area held the true source.

**Gate.** Until this passes, the page keeps its "not yet validated" warning.

## 6. Field use

* Runs fully offline on a laptop, with saved terrain and manual weather entry.
* Report entry fast enough to use under pressure, with an exportable summary.
* Any real use goes only through the chain of command, after review by CBRN staff
  and the security officer, and alongside the approved systems already in place.
* Real locations and report formats stay out of this public repository.

## Smaller items

* MGRS coordinates for report entry and display, since that is how positions are
  usually passed in the field.

* Confirm the Briggs urban σz coefficient for E‑F against the printed page of the
  1982 handbook (Table 4.5, page 30).
* Move heavy computation into a Web Worker so the page stays responsive. With
  terrain on, an update takes about a second.
* A measured or forecast mixing depth instead of the stability default.
