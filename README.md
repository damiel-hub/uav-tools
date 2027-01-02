# UAV tools

Two web tools for drone mapping in steep terrain. They work without a server: every file you add stays on your own device.

| Tool | For | What it does |
|---|---|---|
| **UAV Planner** (`index.html`) | Computer | Finds flight heights that keep clear of the ground and the canyon walls, shows them in 3D, shows how many photos see each place, puts neighbouring blocks together to save battery, works out flight lines and battery use, writes the mission file (KMZ) for DJI Pilot 2, keeps the GCPs, and makes the pages for the scrapbook (Word or PDF) and the package for the phone |
| **UAV Field** (`field.html`) | Phone | Offline map, your place among the blocks, GCPs and takeoff points, ellipsoidal height from the DEM and from the phone side by side, the numbers to type on the controller, and coordinates for the RTK base station |

## Your data stays with you

This repository holds only the program. Do not add DEMs, orthophotos or `.fieldpack` files to it: a public repository can be read by anyone.

DEMs, photos, geoid models, blocks and points are opened from your own disk and kept in your own browser. The pages carry a security rule (`connect-src 'self'`) that makes the browser refuse connections to any other site. The only exception is the satellite pictures, while they are switched on.

The one exception is the **Satellite** layer of UAV Field, which is off until you switch it on. Its pictures come from the National Land Surveying and Mapping Center in Taiwan, and from Esri elsewhere, so that service sees which part of the map you look at. Your files are not sent.

## Plan a flight

1. **Add your files.** Under **Data**, every kind has its own **Add** button. **Add files** at the top takes any kind, also many at once, and works out what each file is. Use the newest DEM you have: the heights are only as up to date as the DEM. Blocks can also be drawn on the map, with **Draw**.
2. **Set the numbers of each block:** drone, height mode, flight height or photo detail, overlaps, direction of the lines, speed, RTH altitude. Hold a number and slide left or right, click it to type, or drag the slider. The mouse wheel only scrolls. **Suggested settings** puts all of them back to what is chosen for you; **Reverse the route** flies the same lines from the other end, and turns green when that is quicker. The coloured bar shows which heights are too close and which are too coarse. **Use for…** beside the drone and beside the takeoff point gives the same to all blocks, or to those of a group. The word at the top right says whether the block is ready, or what to change first; rest the mouse on **Checks** to see everything that was checked. Rest the mouse on an underlined name or on a symbol and it is explained.
   **Right-click a block** to change its outline, cut it, merge it, rename it, delete it, or take off from that place. The three dots beside its name open the same menu. GCPs, takeoff points and empty places have menus, too. A right-click on one of several selected blocks merges them all.
3. **Set a takeoff point** for each block, or one for all of them. It can also wait until you are on site: in ASL mode the mission file is written without one, with an estimate for Safe Takeoff and RTH altitude, counted from the lowest ground within 500 m. Set both on the controller before you fly; UAV Field shows them. ALT mode counts all heights from the takeoff point, so it needs one. The planner checks the way in and the way home, and counts the battery from takeoff to landing. When one battery is not enough, the bar breaks into one part for each, and the map shows where on the lines the next one goes on: a battery takes photos until it has to go home. Rest the mouse on a part to see the minutes and the lines of that battery, and only its flight on the map. On the map and in 3D the way out is green and the way back is orange.
4. **Optimise** puts neighbours together, because most of a small block's battery goes into takeoff, the way there and home, and landing. It does so when one battery is enough, one height suits both, and no place in your outlines loses photos it needs. Blocks with different takeoff points are put together too: the new one keeps the takeoff point that makes the shortest flight. **Undo** brings your blocks back. To choose yourself, select blocks with Shift and merge them, or use **Cut in two** in the menu of a block. A longer block can take the drone around a bend and out of radio contact, so look at the result first.
5. The buttons at the right of the map show more. **Coverage** shows how many photos see each place, all flights together: green is 5 or more, yellow is 3 or 4. **Photo detail** shows the size of a pixel on the ground, in colours and in figures.
6. **Look at it in 3D.** Drag to turn, right-drag to move, scroll to zoom. Red is too close to the ground. The target beside the name of the block brings you back to it.
7. **Check the GCPs** in their own tab; a click on a GCP on the map opens it: type new coordinates into the table, or right-click a point to move, rename or delete it.
8. **Export** has every file in one place. **Controller**: the mission files, for all blocks or for one; a block that cannot be saved says why. **Phone**: the package for UAV Field; UAV Planner on another computer opens it too, with **Add files**, and has the same blocks, heights, GCPs and terrain. **Scrapbook and GCPs**: **Save Word** and **Save PDF** make the pages for the field, for one river or for all: a map with the blocks, their flight heights and the GCPs, and a table to fill in on site. A river that does not fit on one map at 1:15,000 gets a map of all of it, and as many numbered maps as it needs. **Tables and layers**: CSV, and the blocks and the GCPs for QGIS.

Drag the border between the panel and the map to make the panel wider or narrower; a double-click brings back the normal width. The first button at the top left of the map puts the panel away.

A new DEM never changes a flight height by itself. When it suggests another one, a yellow box says so, and you decide.

**Several DEMs** can be used together, for example of several surveys. The upper one in the list under **Data** counts, and the others fill its gaps. The newer survey comes first, by the date in the file name (`20260122_…`, `2022Jan_…`) or else the date of the file; DEMs with cells of 10 m or more always come last. Drag a row by its grip to change the order, or clear its box to leave it out. **Orthophotos** work in the same way, and **Satellite** can lie between them. Satellite is the only thing that is fetched from another site (NLSC in Taiwan, Esri elsewhere), and only while its box is ticked; it is not shown in 3D.

**How a DEM is read:** every value in the file is looked at, and each cell of 2 m keeps the highest one, so a treetop or the edge of a cliff is not averaged away. A DEM that was already averaged to 1 m has lost some of them: in narrow, wooded valleys use the 10 or 50 cm one. A single wrong spike makes the planner more careful, never less.

**The phone has the same terrain:** the package holds the same 2 m cells with the same heights, and UAV Field works out the distances with the same program. Only the area is smaller: 1 km around your blocks, GCPs and takeoff points. Make a package again when it was made before January 2027 and has ground above 2776 m: such heights were not kept right.

**To take a whole catchment along,** right-click its stream, also inside a block, and choose **Include the catchment above here**. Its outline is drawn on the map, and all of it is then in the package, in full detail. When the terrain that was read does not reach that far, a message names the DEMs to add once more. Blocks and catchments together can cover up to about 170 km². A right-click inside the outline removes it.

**Groups:** in the tables, the name of a group stands above its rows, as in QGIS. The arrow puts its rows away, and the box takes the group off the map; what is hidden is still planned and saved. Select rows, right-click, **Group**: they become a group at once, called Group 1 until you double-click its name to change it. Drag a row onto a group to put it there, or below the table to take it out. **Rename the blocks…** or **Rename the GCPs…** in the menu of a group gives all of them new names: type the first one, such as `pt1`, and the others follow as pt2, pt3. With several rows selected, **Rename…** does the same for those. A click on the name of a group selects all of it, and a right-click takes it apart or saves its mission files. GCPs without a group are sorted by the letters of their names; when they get other names, the group stays together.

**Selecting:** a click selects one row, and a second click lets go of it. Ctrl adds or takes out one, and Shift takes all in between, also from group to group. On the map, Shift and Ctrl both add or take out one. A click on an empty place of the map, or on anything else in the panel, lets go of everything. With several blocks or GCPs selected, the numbers above the table are those of the selection. Rest the mouse on the flights, minutes, photos or batteries to see how much of it each drone flies.

A DEM of more than about 170 km² is shown whole, as an overview in coarse cells. Flight heights never use the overview: around your blocks the file is read in full detail, also when you draw a new block somewhere else. After the page has been closed, add the file again before you do that. Blocks and points that lie too far apart have to be planned separately.

## How close and how high

- **OH and EH:** OH is the height above sea level, EH the ellipsoidal height. Distances and photo detail are worked out with the heights of the DEM. A DEM is taken as OH unless its file name says EH; **Data** shows which, and there you can change it. When the name says neither and there is nothing to check it with, a message says that it is read as OH. Two DEMs, or a DEM and measured points, that are apart by the geoid height bring a warning. The drone flies by EH, so for the display and the mission files the geoid height is added: EH = OH + geoid height. Add the geoid model of your country, or EGM96 is used.
- The gear at the end of the tabs opens **Settings**: coarsest detail and overlaps for all blocks, and the safe distance and battery time of each drone. **About** is at the bottom.
- **Safe distance**, 40 m unless you change it under **Settings**, is kept in every direction: from the ground below the drone and from the walls beside it, also when they are outside the block. Every cell of the DEM counts; nothing has to be recognised as a slope. Many fine DEMs are bare ground without trees, and rivers change, so the distance has to leave room for that. With a DEM from a recent drone survey, which shows the trees, 30 m is enough.
- **There is no limit at 400 ft (120 m).** The planner takes it that you have an approval to fly higher, and only mentions the height. The highest height is where the photos of the lowest ground get coarser than the **Coarsest detail** under Settings. Without an approval, type a lower height.
- **RTH altitude** is the flight height above the takeoff point, or the highest ground on the way plus the safe distance, whichever is more. The same number is used as Safe Takeoff Altitude. You can type your own; a number that is too low for the way home is refused. That is a rule of this planner, not of DJI: the drone flies home at the height you give it.
- **Photos per place:** 5 or more is what [Pix4D's quality report](https://support.pix4d.com/hc/en-us/articles/202558679) shows in green, as good. The planner says how much of each block has that many, counted with all flights that reach it.
- **GCPs:** in a narrow valley one about every 200 m, on alternating banks, with a pair at each end, is enough for a flight without RTK ([Ferrer-González et al. 2020](https://www.mdpi.com/2072-4292/12/15/2447)). With RTK and a base station on a surveyed point 3 to 5 are enough, and a few more to check the result. Without any, a wrong base station coordinate goes unnoticed.
- **Number of photos:** as the controller counts it. The camera shoots by time, also while the drone turns, so a faster flight takes a few more. Along the lines nothing changes.

## Fly it with DJI Pilot 2

1. Copy the KMZ files to a microSD card and put it into the controller.
2. In DJI Pilot 2, open **Flight Route**, tap **Import Route (KMZ/KML)** and choose the file.
3. Open the route and compare it with **Details** in the planner: photo detail, length, time and number of photos.
4. Set Max Altitude on the controller higher than the RTH Altitude.
5. Take off from somewhere else than planned? Then set Safe Takeoff Altitude and RTH Altitude again. UAV Field shows both for the place where you stand.

The files are for the Mavic 3E and the Matrice 4E. The Phantom 4 RTK reads KML instead: the same button then writes that. The mission files follow [DJI's description of the format](https://github.com/dji-sdk/Cloud-API-Doc). They have not been flown yet, so try the first one over open ground.

## Put it online with GitHub Pages

1. Make a new public repository on GitHub.
2. Choose **uploading an existing file**, drop in all the files of this folder, and commit.
3. Open **Settings > Pages**, set **Source** to *Deploy from a branch*, choose `main` and `/ (root)`, and save.
4. After a minute the tools are at `https://<your name>.github.io/<repository>/`. Phones that open this address get the field app.

To use the planner without a website, open `index.html` from this folder.

## Install the field app on a phone

- **iPhone:** open the address in Safari, tap **Share > Add to Home Screen**, then open it once from the new icon while there is a network. Needs iOS 16.4 or newer.
- **Android:** open the address in Chrome, then choose **Add to Home screen** in its menu.

After that it opens without a network. Send the `.fieldpack` from the planner to the phone, and add it with **Add files**, or later with **+**. If it arrives as a `.zip`, unzip it first.

The app looks for a newer version when it is opened with a network, and shows **Update** once all of it is stored. The end of **Here** says which version is running. Files, marks and changes on the phone stay.

## The phone app

The five signs at the top of the panel are, from left to right: **Here** (a dot), **Points** (a pin), **Blocks** (an outline), **Flight** (a drone) and **Convert** (two arrows). The open one shows its name.

- **Here** is about where you stand: the two heights and your coordinates.
- **Points** and **Blocks** show the groups of the planner. Tap the name of a group to fold it; the box takes it off the map, also in 3D. **Hold a line, then pull it onto a group**; hold it without pulling for the menu, which has **Move to group**, too. Hold the name of a group to rename it. With a location, the nearest group of points comes first. Changes on the phone stay on the phone.
- **Points** is the list: search by name, or type coordinates. Swipe a line to the right to edit it, to the left to delete it. Tap a head of the list to sort by it: **Point** is the name, **Distance** how far away it is, and **Saved** when you saved a mark or changed a point. Tap it again to turn the order round. **All points** and **Marks** keep an order each; **Marks** begins with the newest first.
- **Info** opens when you tap a line, a point or any other place on the map. It has the distance, the compass, the coordinates, and the heights from the terrain (DEM) and from satellites (the saved GPS height, or a GNSS receiver), each as EH and OH and ready to be copied. **✕** closes it, lets go of the place, and brings you back to where you were. A tap inside a block opens the block first; tap the open block again for the place itself. With **Flight** open, a tap on a block chooses it for the flight; a tap inside the chosen block, or outside all of them, is the takeoff place.
- **Blocks** lists the blocks, with the same swipes. **Info** of a block lists its flight height, drone, settings, battery and photos. The **pencil** opens it for editing: name, note, drone, outline, safe distance, height, overlaps, speed and line direction. Slide a finger left or right over a number to change it, or tap it to type. The safe distance counts for this block only; a height that was not set by hand follows it, and it follows another drone, too. A speed that the other drone cannot fly goes back to its usual one. A change shows at once, on the map and in 3D, and is kept with **Save**. **Suggested** goes back to what the terrain suggests. While it is open, the outline can be changed on the map: pull a corner, or pull a small dot on an edge to make a new corner; the height and the battery are worked out again while you do it. Pull the panel down for more room. **New block** opens the same page with a square to start from. An outline that you change here stays on the phone; share it as KML to take it back to the planner.
- **3D** shows the terrain with the blocks at their flight height. It opens at once; where blocks are too close to the ground turns red a moment later. Tap a block for its flight lines. One finger moves the ground. Two fingers zoom and turn it; both up or down look flatter or steeper. Points and blocks can be tapped and held as on the flat map.
- **The pin on the map** saves a mark: the place you tapped, or else where you stand. Give it a name and a note, then **Save** or **Cancel**. Marks are pink. Where you stand is measured the moment you press the pin, and gets more exact while the form is open. You can press **Save** at once: the mark is kept as soon as the position is there. When the phone finds none in 15 seconds, the last one is shown with its age.
- **Hold a point**, on the map or in the list, for **Edit**, **Move**, **Share** and **Delete**. On its page, the pencil edits it and the three dots hold the rest. **Hold an empty place** to add a point or a block there; holding a block offers a point there, too. To move a point, slide the map under the cross; this works in 3D, too. A planned takeoff point takes its blocks along. A measured height belongs to the old place, so it is dropped. **Back to its place** in the same menu brings a point of the package back. **Undo** is there for a few seconds after you delete or move something. A deleted point of the package comes back when you add the package again.
- **Share all** is under **Marks** in the list. It makes a CSV file with your marks and notes that UAV Planner, UAV Field, QGIS and Excel can open. A mark from the phone keeps its GPS error; it is not a surveyed point. Marks stay when you remove the package, but they are lost if the browser data is cleared, so share them at the end of the day.
- **Flight** has the numbers for the controller. Choose the block, then take off from where you are or from the selected place. At another place the takeoff height comes from the DEM at first, where you are from the phone's GPS; you can switch between the two. A mark brings its own saved height; for any other place, GPS is the height where you stand. When they differ by more than the GPS error, the fix is poor or the ground has changed since the DEM was made. The map and the 3D view show the way there in green and the way back in orange; the round button beside the block brings both into view. You can take off from above the flight, for example from a road over the valley: the drone climbs to the safe height, flies over, goes down to its lines, and climbs again on the way home. This needs ASL mode. Below the numbers are the battery, the time in the air and the photos for a flight from there. When it takes more than one battery, tap a part of the bar to see what that battery does. **Reverse the route** flies the same lines from the other end. The button turns green and says how much time it saves when that is the better way. **Save KMZ for the controller** writes a mission file with exactly these numbers. Copy it to the microSD card of the controller, with a card reader on the phone, then in Pilot 2: Flight Route, Import Route. The **pencil** beside the block opens it for editing; **Save** and **Cancel** both come back to Flight, with the same takeoff place.
- **Convert** is for a GNSS receiver: type latitude and longitude, degrees with minutes and seconds, or E and N, and one of the two heights. A tap on the map fills in that place, too; the same place again empties the box. A place that is selected in another tab comes along when you open Convert, unless you have typed something there; then a button offers it. It gives the other forms, the other height, and the numbers for the RTK base station. **Save as a mark** keeps the place with its measured height, so you know where the base stood.
- Only one thing is selected at a time. Tapping the same place again lets go of it, too.

## The map on the phone

- **Layers:** the button at the top right switches the orthophoto, the satellite pictures and the terrain on and off. Drag a layer by its handle to change the order. The satellite pictures need a network; the other two come from the package.
- **Turning:** turn two fingers on the map. The compass needle that then appears at the right brings north back to the top.
- **Location:** the round button brings the map back to you; what you selected stays. Press it again and the map turns with the phone; once more, and north is at the top. The blue beam shows where the phone points. An iPhone asks for permission when you first tap the screen.
- **Dial:** on the card of a point, tap it to change between the direction of the point and north.
- **Panel:** pull it down for more map, up for more numbers.
- **Battery of the phone:** the app only draws when something on the screen changes, and does not ask for the location while another app is in front. What is left is the screen, the location and the search for a network: in a valley without reception, wait for the blue dot, then switch on airplane mode and leave Location on.

## Files it reads

- DEM, orthophoto, geoid: GeoTIFF in UTM, TWD97 or degrees; uncompressed, LZW, Deflate or PackBits (JPEG too for photos). DEM cells of 50 m or less
- Blocks and points: shapefile (`.shp`, `.prj` and `.dbf` together), KML, KMZ, GeoJSON; CSV for points, also straight from a GNSS receiver
- Missions: KMZ for DJI Pilot 2

The 3D view needs WebGL 2, which current versions of Chrome, Edge, Firefox and Safari have.

## What it does not know

Power lines, cables, new buildings, and trees that the DEM does not show. Look around before every takeoff, and test new settings over open ground first.

EGM96 geoid grid: NGA, public domain. How DJI Pilot 2 lays out its lines was measured by the [FlyPath](https://github.com/dronnix-io/FlyPath) project; the program here is written from scratch.
