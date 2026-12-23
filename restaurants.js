const SEARCH_URL = "https://overpass-api.de/api/interpreter";
const ZIP_URL = "https://api.zippopotam.us/us/";
const METERS_PER_MILE = 1609;
const MAX_DOWNLOAD = 6e6;
const SAVED = "restaurant-likes";
const PHOTOS = "restaurant-photos-2";
// The free page reader allows 20 pages a minute: 4 at once to start, then one every 4 seconds.
const READER = "https://r.jina.ai/";
const READER_BURST = 4;
const READER_GAP = 4000;
const PHOTOS_AHEAD = 12;
const SWIPE_DISTANCE = 90;

const $ = (id) => document.getElementById(id);
// Everything found and not swiped yet, in random order. The deck is the part of it that passes the filter.
let pool = [];
let deck = [];
let unselected = new Set(); // Food types turned off in the filter.
let likes = load(SAVED, []);
let photos = load(PHOTOS, {});
for (const place of likes) place.photo ??= photos[place.id];
let searches = 0;

function load(key, empty) {
  try { return JSON.parse(localStorage.getItem(key)) || empty; } catch { return empty; }
}

function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function showMessage(text, canStart = false) {
  $("message-text").textContent = text;
  $("start").hidden = !canStart;
  $("message").hidden = false;
  $("swiper").hidden = $("filter").hidden = true;
  $("filter-button").hidden = !canStart || !pool.length;
}

function locate() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("This browser can't share your location."));
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lon: coords.longitude }),
      (err) =>
        reject(new Error(
          err.code === err.PERMISSION_DENIED
            ? "Location is blocked for this site. On an iPhone, open Settings, Privacy & Security, Location Services, Safari Websites, and choose While Using the App."
            : "Your location could not be found."
        )),
      { timeout: 15000, maximumAge: 300000 }
    );
  });
}

async function locateZip(zip) {
  let res, data;
  try {
    res = await fetch(ZIP_URL + zip, { signal: AbortSignal.timeout(10000) });
    data = await res.json();
  } catch {
    throw new Error("The ZIP code lookup is offline. Wait a minute, then try again.");
  }
  const spot = data.places?.[0];
  if (res.status === 404 || (res.ok && !spot?.latitude)) throw new Error(`ZIP code ${zip} was not found. Check the numbers.`);
  if (!res.ok) throw new Error("The ZIP code lookup is busy. Wait a minute, then try again.");
  return { lat: Number(spot.latitude), lon: Number(spot.longitude) };
}

// Overture lists far more restaurants, but its squares are huge in dense cities, where OpenStreetMap is thorough.
async function search(here) {
  try {
    const places = await searchOverture(here);
    if (places) return places;
  } catch (err) {
    console.warn("Overture search failed, using OpenStreetMap", err);
  }
  const places = await searchOpenStreetMap(here, 3);
  return places.length < 15 ? searchOpenStreetMap(here, 10) : places;
}

async function searchOverture(here) {
  const map = await openOverture(AbortSignal.timeout(20000));
  const within = async (miles) => {
    const plan = await map.plan(here, miles);
    return plan.bytes > MAX_DOWNLOAD ? null : overturePlaces(await map.read(plan), here, miles);
  };
  const places = (await within(5)) || (await within(3));
  return places && places.length < 15 ? (await within(10)) || places : places;
}

async function searchOpenStreetMap(here, miles) {
  // Three decimals is about a city block: close enough to search, without sending an exact address.
  const spot = `${here.lat.toFixed(3)},${here.lon.toFixed(3)}`;
  // shortcut: at most 1000 places, picked by the server; use a smaller circle if a big city needs all of them.
  const query = `[out:json][timeout:20];nwr(around:${miles * METERS_PER_MILE},${spot})[amenity~"^(restaurant|fast_food)$"][name];out center tags 1000;`;
  let data;
  try {
    const res = await fetch(SEARCH_URL, {
      method: "POST",
      body: new URLSearchParams({ data: query }),
      signal: AbortSignal.timeout(25000),
    });
    data = await res.json();
  } catch {
    throw new Error("The restaurant search is busy or offline. Wait a minute, then try again.");
  }
  // The server reports running out of time as a remark, not as an error.
  if (data.remark && !data.elements.length) throw new Error("The restaurant search took too long.");
  return toPlaces(data.elements, here);
}

async function find(zip) {
  pool = [];
  unselected.clear();
  $("filter-button").textContent = "Filter";
  try {
    showMessage(zip ? `Finding ZIP code ${zip}…` : "Finding your location…");
    const here = await (zip ? locateZip(zip) : locate());
    showMessage("Looking for restaurants…");
    const places = await search(here);
    if (!places.length) return showMessage("No restaurants found within 10 miles.", true);
    pool = shuffle(places.filter((p) => !likes.some((l) => samePlace(l, p))));
    deck = [...pool];
    showMessage("Finding photos…");
    for (const place of pool) if (place.photo === undefined && !place.file && place.id in photos) place.photo = photos[place.id];
    keepPhotosReady(++searches);
    await firstPhotos();
    showDeck();
  } catch (err) {
    showMessage(err.message, true);
  }
}

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// Waits until the first two cards have a photo or are known to have none. 7 seconds at most.
async function firstPhotos() {
  const waiting = () => deck.slice(0, 2).some((p) => !p.looked || (p.website && p.photo === undefined));
  for (let i = 0; i < 35 && waiting(); i++) await sleep(200);
}

// Chains: a freely licensed photo of one of their locations, from Wikimedia Commons. 50 places at most.
async function findChainPhotos(places) {
  const chains = places.filter((p) => p.photo === undefined);
  if (!chains.length) return;
  const get = async (url, params) => {
    const res = await fetch(`${url}?${new URLSearchParams({ format: "json", origin: "*", ...params })}`, { signal: AbortSignal.timeout(6000) });
    return res.json();
  };
  // Wikidata items with one of these names that are a restaurant chain, fast food chain or fast food restaurant.
  // All names are tried, because the map doesn't mark every chain.
  const chosen = (p) => p.file || CHAIN_PHOTOS[nameKey(p.name)];
  const names = [...new Set(chains.filter((p) => !chosen(p)).flatMap((p) => p.names))].map((name) => JSON.stringify(name) + "@en");
  const found = await get("https://query.wikidata.org/sparql", {
    query: `SELECT ?n ?i WHERE { VALUES ?n { ${names.join(" ")} } VALUES ?t { wd:Q18534542 wd:Q18509232 wd:Q1251750 }
      ?b rdfs:label|skos:altLabel ?n ; wdt:P18 ?i ; wdt:P31/wdt:P279* ?t }`,
  });
  const letters = (text) => plain(text).replace(/[^a-z0-9]/g, "");
  const files = new Map(
    found.results.bindings
      .map(({ n, i }) => [n.value, "File:" + decodeURIComponent(i.value.split("/").pop())])
      // The file has to be named after the chain, and not show its headquarters.
      .filter(([name, file]) => letters(file).includes(letters(name).slice(0, 4)) && !/headquarter|\bhq\b|corporate|office|lobby/i.test(file))
  );
  for (const place of chains) place.file = chosen(place) || files.get(place.names.find((name) => files.has(name)));
  const titles = [...new Set(chains.map((p) => p.file).filter(Boolean))];
  if (!titles.length) return;
  const { query } = await get("https://commons.wikimedia.org/w/api.php", {
    action: "query", formatversion: "2", prop: "imageinfo", iiprop: "url|extmetadata",
    iiextmetadatafilter: "Artist|LicenseShortName", iiurlwidth: "800", titles: titles.join("|"),
  });
  for (const place of chains) {
    const info = place.file && query.pages.find((page) => page.title === place.file)?.imageinfo?.[0];
    if (!info) continue;
    // The author's name arrives as HTML. Keep only its text.
    const html = info.extmetadata.Artist?.value || "";
    const artist = new DOMParser().parseFromString(html, "text/html").body.textContent.trim().slice(0, 24) || "Unknown author";
    place.photo = {
      url: info.thumburl,
      credit: `${place.file === "File:Greenfield Carnegie Library.jpg" ? "" : "Another location. "}By ${artist}, ${info.extmetadata.LicenseShortName?.value || "see license"}`,
      link: info.descriptionurl,
    };
  }
}

// Looks up photos for the next dozen cards, slowly enough for the free page reader. Runs until the next search.
async function keepPhotosReady(search) {
  let read = 0;
  while (search === searches) {
    const soon = deck.slice(0, PHOTOS_AHEAD);
    if (soon.some((p) => !p.looked)) {
      const batch = deck.filter((p) => !p.looked).slice(0, 50);
      await findChainPhotos(batch).catch(() => {});
      for (const place of batch) {
        place.looked = true;
        photoArrived(place);
      }
    }
    const next = soon.find((p) => p.website && p.photo === undefined && !p.asked);
    if (next) readWebsite(next);
    await sleep(next && ++read >= READER_BURST ? READER_GAP : 200);
  }
}

async function readWebsite(place) {
  place.asked = true;
  try {
    const res = await fetch(READER + place.website, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`Page reader answered ${res.status}`);
    const { data } = await res.json();
    let photo = null;
    for (const url of photoCandidates(data, place.name)) {
      if (!(await isPhoto(url))) continue;
      photo = { url, credit: "Photo from the restaurant's website", link: place.website };
      break;
    }
    place.photo = photo;
  } catch {
    place.photo = null; // Slow or blocked website. Not saved, so it gets another chance next visit.
    return;
  }
  photos[place.id] = place.photo;
  save(PHOTOS, photos);
  if (place.photo) photoArrived(place);
}

// Loads the picture and rules out small or stretched ones, which are usually logos.
function isPhoto(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.referrerPolicy = "no-referrer";
    img.onload = () => resolve(img.naturalWidth >= 300 && img.naturalHeight >= 200 && Math.abs(Math.log(img.naturalWidth / img.naturalHeight)) < 1);
    img.onerror = () => resolve(false);
    setTimeout(resolve, 8000, false);
    img.src = url;
  });
}

function photoArrived(place) {
  const card = [...$("deck").querySelectorAll(".place:not(.gone)")].find((c) => c.place === place);
  if (card) showPhoto(card, place);
  // Liked before its photo was found.
  if (likes.includes(place)) {
    save(SAVED, likes);
    showLikes();
  }
}

function showDeck() {
  if (!deck.length) return showMessage(pool.length ? "That's every place with those food types. Tap Filter to pick others." : "That's every place nearby.", true);
  if ($("swiper").hidden) $("deck").replaceChildren();
  $("message").hidden = $("filter").hidden = true;
  $("swiper").hidden = $("filter-button").hidden = false;
  $("filter-button").setAttribute("aria-expanded", "false");
  showCards();
  $("now").textContent = `${deck[0].name}, ${deck[0].kind}, ${distance(deck[0])}`;
}

// Two cards: the current one, and the next one waiting under it. Cards flying away finish on their own.
function showCards() {
  const showing = deck.slice(0, 2);
  const cards = [...$("deck").querySelectorAll(".place:not(.gone)")];
  for (const card of cards) if (!showing.includes(card.place)) card.remove();
  const [top, next] = showing.map((place) => cards.find((card) => card.place === place) || makeCard(place));
  top.inert = false;
  if (!top.isConnected) $("deck").prepend(top);
  if (next) {
    next.inert = true;
    if (!next.isConnected) $("deck").prepend(next);
  }
}

function distance(place) {
  return place.miles < 0.1 ? "less than 0.1 miles" : `${place.miles.toFixed(1)} miles`;
}

function makeCard(place) {
  const card = $("place-template").content.cloneNode(true).firstElementChild;
  card.place = place;
  card.querySelector("h2").textContent = place.name;
  card.querySelector(".no-photo strong").textContent = place.kind;
  card.querySelector(".kind").textContent = place.kind;
  card.querySelector(".where").textContent = [distance(place), place.address].filter(Boolean).join(" · ");
  card.querySelector(".more").href = mapsLink(place);
  card.addEventListener("pointerdown", drag);
  showPhoto(card, place);
  return card;
}

// An example photo of the food type stands in until a real photo arrives, or for good if there is none.
function showPhoto(card, place) {
  const photo = place.photo || examplePhoto(place);
  if (card.querySelector(".screen img")?.src === photo.url) return;
  const img = new Image();
  img.alt = "";
  img.draggable = false;
  if (card.matches("li")) img.loading = "lazy";
  img.referrerPolicy = "no-referrer";
  img.onerror = () => {
    if (!img.isConnected) return; // Another place has taken its spot.
    img.remove();
    if (place.photo !== photo) return;
    place.photo = null;
    delete photos[place.id];
    save(PHOTOS, photos);
    showPhoto(card, place);
  };
  img.src = photo.url;
  card.querySelector(".screen img")?.remove();
  card.querySelector(".screen").append(img);
}

// Most of the free photos may only be used with a credit. Lists one for every photo in the likes and the swiper.
function showCredits() {
  const credits = new Map();
  for (const place of [...likes, ...pool]) {
    const { credit, link } = place.photo || examplePhoto(place);
    credits.set(link, place.photo ? `${place.name}: ${credit}` : credit);
  }
  $("photo-credits").replaceChildren(
    ...[...credits].map(([link, credit]) => {
      const source = document.createElement("a");
      source.href = link;
      source.target = "_blank";
      source.rel = "noopener";
      source.textContent = credit;
      const item = document.createElement("li");
      item.append(source);
      return item;
    })
  );
}

function drag(down) {
  if (down.target.closest("a") || down.button !== 0 || !down.isPrimary) return;
  const card = down.currentTarget;
  let dx = 0;
  const move = (e) => {
    if (e.pointerId !== down.pointerId) return;
    dx = e.clientX - down.clientX;
    card.style.translate = `${dx}px`;
    card.style.rotate = `${dx / 18}deg`;
    card.style.setProperty("--yes", Math.max(0, dx / SWIPE_DISTANCE));
    card.style.setProperty("--no", Math.max(0, -dx / SWIPE_DISTANCE));
  };
  const end = (e) => {
    if (e.pointerId !== down.pointerId) return;
    stop.abort();
    card.classList.remove("dragging");
    const quick = Math.abs(dx) > 30 && Math.abs(dx) / (e.timeStamp - down.timeStamp) > 0.5;
    // A pointercancel means the browser took over to scroll the page.
    if (e.type === "pointerup" && card.isConnected && !card.classList.contains("gone") && (Math.abs(dx) > SWIPE_DISTANCE || quick)) {
      swipe(dx > 0);
    } else if (!card.classList.contains("gone")) card.removeAttribute("style");
  };
  const stop = new AbortController();
  card.setPointerCapture(down.pointerId);
  card.classList.add("dragging");
  card.addEventListener("pointermove", move, { signal: stop.signal });
  card.addEventListener("pointerup", end, { signal: stop.signal });
  card.addEventListener("pointercancel", end, { signal: stop.signal });
}

function swipe(liked) {
  if ($("swiper").hidden) return;
  const card = $("deck").querySelector(".place:not(.gone, [inert])");
  const place = deck.shift();
  pool.splice(pool.indexOf(place), 1);
  card.classList.add("gone");
  card.inert = true;
  card.style.setProperty(liked ? "--yes" : "--no", 1);
  card.style.translate = `${liked ? 120 : -120}vw`;
  card.style.rotate = `${liked ? 25 : -25}deg`;
  setTimeout(() => card.remove(), 400);
  if (liked) {
    likes.unshift(place);
    save(SAVED, likes);
    showLikes();
  }
  showDeck();
}

function openFilter() {
  const counts = new Map();
  for (const place of pool) for (const type of foodTypes(place)) counts.set(type, (counts.get(type) || 0) + 1);
  $("filter-types").replaceChildren(
    ...[...counts].sort(([a], [b]) => a.localeCompare(b)).map(([type, count]) => {
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = !unselected.has(type);
      box.addEventListener("change", () => {
        unselected[box.checked ? "delete" : "add"](type);
        applyFilter();
      });
      const label = document.createElement("label");
      label.append(box, `${type} (${count})`);
      return label;
    })
  );
  applyFilter();
  $("swiper").hidden = $("message").hidden = true;
  $("filter").hidden = false;
  $("filter-button").setAttribute("aria-expanded", "true");
}

function applyFilter() {
  deck = pool.filter((place) => foodTypes(place).some((type) => !unselected.has(type)));
  const all = $("filter-types").querySelectorAll("input").length;
  const on = $("filter-types").querySelectorAll(":checked").length;
  $("filter-button").textContent = on < all ? `Filter (${on})` : "Filter";
  $("filter-all").textContent = on < all ? "Select all" : "Unselect all";
  $("filter-done").disabled = !on;
  $("filter-done").textContent = !on ? "Pick a food type" : deck.length === 1 ? "Show 1 place" : `Show ${deck.length} places`;
}

function showLikes() {
  $("likes").hidden = $("likes-link").hidden = !likes.length;
  $("spin").hidden = likes.length < 2;
  $("likes-link").textContent = `♥ ${likes.length}`;
  $("likes-link").setAttribute("aria-label", `See your likes: ${likes.length}`);
  $("likes-list").replaceChildren(
    ...likes.map((place) => {
      const link = document.createElement("a");
      link.href = mapsLink(place);
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = `${place.emoji} ${place.name}`;
      const screen = document.createElement("div");
      screen.className = "screen";
      const words = document.createElement("div");
      words.append(link, place.kind);
      const item = document.createElement("li");
      item.append(screen, words);
      showPhoto(item, place);
      return item;
    })
  );
}

const SLICE_COLORS = [["#f2b632", "#16110f"], ["#c8321f", "#fff6df"], ["#0a7588", "#fff6df"], ["#f6e7c4", "#16110f"]];
let onWheel = []; // Respins take places off the wheel. They stay in the likes.
let picked = null; // Nothing while the wheel is turning.

function drawWheel() {
  const count = onWheel.length;
  const tallest = 260 / count;
  const make = (tag, attributes) => {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
    return el;
  };
  const edge = (i) => {
    const angle = (i / count) * 2 * Math.PI;
    return `${98 * Math.sin(angle)} ${-98 * Math.cos(angle)}`;
  };
  $("wheel").replaceChildren(
    ...onWheel.flatMap(({ name }, i) => {
      // The last slice also touches the first one, so it can't have the same color.
      const [fill, ink] = SLICE_COLORS[i && i === count - 1 && i % 4 === 0 ? 1 : i % 4];
      const slice = count === 1 ? make("circle", { r: 98, fill }) : make("path", { d: `M0 0L${edge(i)}A98 98 0 0 1 ${edge(i + 1)}Z`, fill });
      // Short names are bigger. Names that would get too small to read are cut off instead.
      const size = Math.max(Math.min(7, tallest), Math.min(11, tallest, 70 / (name.length * 0.6)));
      const longest = Math.floor(70 / (size * 0.55));
      const label = make("text", { x: 93, dy: ".35em", "font-size": size, fill: ink, transform: `rotate(${((i + 0.5) * 360) / count - 90})` });
      label.textContent = name.length > longest ? name.slice(0, longest - 1).trim() + "…" : name;
      return [slice, label];
    })
  );
}

function stopWheel() {
  for (const turning of $("wheel").getAnimations()) turning.cancel();
}

async function spin() {
  stopWheel();
  picked = null;
  drawWheel();
  $("picked").textContent = "Spinning…";
  $("spinner").classList.remove("done");
  $("respin").setAttribute("aria-disabled", true);
  const winner = Math.floor(Math.random() * onWheel.length);
  const end = 5 * 360 + wheelStop(onWheel.length, winner, 0.15 + Math.random() * 0.7);
  showPhoto($("spinner"), onWheel[winner]); // Hidden until the wheel stops, so it has time to load.
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const turning = $("wheel").animate([{ transform: "rotate(0deg)" }, { transform: `rotate(${end}deg)` }], {
    duration: still ? 1 : 4500,
    easing: "cubic-bezier(.12, .7, .1, 1)",
    fill: "forwards",
  });
  try {
    await turning.finished;
  } catch {
    return; // Closed before it stopped.
  }
  picked = onWheel[winner];
  const name = document.createElement("strong");
  name.textContent = picked.name;
  $("picked").replaceChildren(name, ` ${picked.kind}`);
  $("picked-link").href = mapsLink(picked);
  $("spinner").classList.add("done");
  $("respin").textContent = onWheel.length > 1 ? "Respin" : "Start over";
  $("respin").removeAttribute("aria-disabled");
}

$("spin").addEventListener("click", () => {
  onWheel = [...likes];
  $("respin").textContent = "Respin";
  $("spinner").showModal();
  spin();
});
$("respin").addEventListener("click", () => {
  if (!picked) return;
  onWheel = onWheel.length > 1 ? onWheel.filter((place) => place !== picked) : [...likes];
  spin();
});
$("spinner-close").addEventListener("click", () => $("spinner").close());
$("spinner").addEventListener("close", stopWheel);

$("credits").addEventListener("toggle", showCredits);
$("find").addEventListener("click", () => find());
$("zip-form").addEventListener("submit", (e) => {
  e.preventDefault();
  find($("zip").value);
});
$("filter-button").addEventListener("click", () => ($("filter").hidden ? openFilter() : showDeck()));
$("filter-done").addEventListener("click", showDeck);
$("filter-all").addEventListener("click", () => {
  if ($("filter-types").querySelector("input:not(:checked)")) unselected.clear();
  else for (const place of pool) for (const type of foodTypes(place)) unselected.add(type);
  openFilter();
});
$("like").addEventListener("click", () => swipe(true));
$("nope").addEventListener("click", () => swipe(false));
document.addEventListener("keydown", (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey || $("spinner").open) return;
  if (e.key === "ArrowRight") swipe(true);
  if (e.key === "ArrowLeft") swipe(false);
});
$("clear-likes").addEventListener("click", () => {
  if (!confirm("Clear all your likes?")) return;
  likes = [];
  save(SAVED, likes);
  showLikes();
});
showLikes();
try { localStorage.removeItem("restaurant-photos"); } catch {} // Photos saved by an older version, with some logos.
