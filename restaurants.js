const SEARCH_URL = "https://overpass-api.de/api/interpreter";
const METERS_PER_MILE = 1609;
const SAVED = "restaurant-likes";
const PHOTOS = "restaurant-photos";
// The free page reader allows 20 pages a minute: 4 at once to start, then one every 4 seconds.
const READER = "https://r.jina.ai/";
const READER_BURST = 4;
const READER_GAP = 4000;
const PHOTOS_AHEAD = 12;
const SWIPE_DISTANCE = 90;

const $ = (id) => document.getElementById(id);
let deck = [];
let likes = load(SAVED, []);
let photos = load(PHOTOS, {});
let searches = 0;

function load(key, empty) {
  try { return JSON.parse(localStorage.getItem(key)) || empty; } catch { return empty; }
}

function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function showMessage(text, button) {
  $("message-text").textContent = text;
  $("find").textContent = button || "";
  $("find").hidden = !button;
  $("message").hidden = false;
  $("swiper").hidden = true;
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

async function search(here, miles) {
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

async function find() {
  try {
    showMessage("Finding your location…");
    const here = await locate();
    showMessage("Looking for restaurants…");
    let places = await search(here, 3);
    if (places.length < 15) places = await search(here, 10);
    if (!places.length) return showMessage("No restaurants found within 10 miles.", "Try again");
    deck = shuffle(places.filter((p) => !likes.some((l) => l.id === p.id)));
    showMessage("Finding photos…");
    await findPhotos(deck, ++searches);
    showDeck();
  } catch (err) {
    showMessage(err.message, "Try again");
  }
}

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// Starts the photo search. Resolves once a few photos are ready, or after 7 seconds.
async function findPhotos(places, search) {
  for (const place of places) if (place.id in photos) place.photo = photos[place.id];
  const started = (async () => {
    await findChainPhotos(places).catch(() => {});
    readWebsites(search);
    const waiting = () => deck.some((p) => p.website && p.photo === undefined);
    while (waiting() && deck.filter((p) => p.photo && !p.photo.chain).length < 2) await sleep(200);
  })();
  await Promise.race([started, sleep(7000)]);
}

// Chains: a freely licensed photo of one of their locations, from Wikimedia Commons.
async function findChainPhotos(places) {
  const chains = places.filter((p) => /^Q\d+$/.test(p.brand) && !p.photo).slice(0, 50);
  if (!chains.length) return;
  const get = async (url, params) => {
    const res = await fetch(`${url}?${new URLSearchParams({ format: "json", origin: "*", ...params })}`, { signal: AbortSignal.timeout(6000) });
    return res.json();
  };
  const brands = await get("https://query.wikidata.org/sparql", {
    query: `SELECT ?b ?i WHERE { VALUES ?b { ${chains.map((p) => "wd:" + p.brand).join(" ")} } ?b wdt:P18 ?i }`,
  });
  const files = new Map(
    brands.results.bindings
      .map(({ b, i }) => [b.value.split("/").pop(), "File:" + decodeURIComponent(i.value.split("/").pop())])
      .filter(([, file]) => !/headquarter|\bhq\b|corporate|office/i.test(file))
  );
  if (!files.size) return;
  const { query } = await get("https://commons.wikimedia.org/w/api.php", {
    action: "query", formatversion: "2", prop: "imageinfo", iiprop: "url|extmetadata",
    iiextmetadatafilter: "Artist|LicenseShortName", iiurlwidth: "800", titles: [...new Set(files.values())].join("|"),
  });
  for (const place of chains) {
    const info = query.pages.find((page) => page.title === files.get(place.brand))?.imageinfo?.[0];
    if (!info) continue;
    // The author's name arrives as HTML. Keep only its text.
    const html = info.extmetadata.Artist?.value || "";
    const artist = new DOMParser().parseFromString(html, "text/html").body.textContent.trim().slice(0, 24) || "Unknown author";
    place.photo = {
      url: info.thumburl,
      credit: `Another location. By ${artist}, ${info.extmetadata.LicenseShortName?.value || "see license"}`,
      link: info.descriptionurl,
      chain: true,
    };
  }
}

// Works through the deck slowly enough for the free page reader, keeping a dozen photos ready.
async function readWebsites(search) {
  for (let turn = 0; search === searches; turn++) {
    const ready = deck.filter((p) => p.photo && !p.photo.chain).length;
    const next = deck.find((p) => p.website && p.photo === undefined && !p.asked);
    if (!next) return;
    if (ready < PHOTOS_AHEAD) readWebsite(next);
    if (turn >= READER_BURST - 1) await sleep(READER_GAP);
  }
}

async function readWebsite(place) {
  place.asked = true;
  try {
    const res = await fetch(READER + place.website, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) return;
    const { data } = await res.json();
    place.photo = null;
    for (const url of photoCandidates(data, place.name)) {
      if (!(await isPhoto(url))) continue;
      place.photo = { url, credit: "Photo from the restaurant's website", link: place.website };
      break;
    }
  } catch {
    return; // Slow or blocked website. It gets another chance next visit.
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
  if ($("swiper").hidden) return;
  if (place === deck[0]) {
    const card = $("deck").querySelector(".place:not(.gone, [inert])");
    showPhoto(card, place);
  } else if (deck[1] && !deck[1].photo) showCards();
}

// Moves the best next place to this position: its own photo first, then a chain photo.
function bringForward(position) {
  const later = deck.slice(position);
  const best = later.find((p) => p.photo && !p.photo.chain) || later.find((p) => p.photo);
  if (!best || (deck[position].photo && !deck[position].photo.chain)) return;
  deck.splice(deck.indexOf(best), 1);
  deck.splice(position, 0, best);
}

function showDeck() {
  if (!deck.length) return showMessage("That's every place nearby.", "Start over");
  if ($("swiper").hidden) {
    $("deck").replaceChildren();
    bringForward(0);
  }
  $("message").hidden = true;
  $("swiper").hidden = false;
  showCards();
  $("now").textContent = `${deck[0].name}, ${deck[0].kind}, ${distance(deck[0])}`;
}

// Two cards: the current one, and the next one waiting under it. Cards flying away finish on their own.
function showCards() {
  if (deck.length > 1) bringForward(1);
  const wanted = deck.slice(0, 2);
  const cards = [...$("deck").querySelectorAll(".place:not(.gone)")];
  for (const card of cards) if (!wanted.includes(card.place)) card.remove();
  const [top, next] = wanted.map((place) => cards.find((card) => card.place === place) || makeCard(place));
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
  if (place.photo) showPhoto(card, place);
  return card;
}

function showPhoto(card, place) {
  const img = new Image();
  const credit = card.querySelector(".credit");
  img.alt = "";
  img.draggable = false;
  img.referrerPolicy = "no-referrer";
  img.onerror = () => {
    img.remove();
    credit.textContent = "";
    place.photo = undefined;
    delete photos[place.id];
    save(PHOTOS, photos);
  };
  img.src = place.photo.url;
  card.querySelector(".screen").append(img);
  credit.textContent = place.photo.credit;
  credit.href = place.photo.link;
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

function showLikes() {
  $("likes").hidden = $("likes-link").hidden = !likes.length;
  $("likes-link").textContent = `♥ ${likes.length}`;
  $("likes-link").setAttribute("aria-label", `See your likes: ${likes.length}`);
  $("likes-list").replaceChildren(
    ...likes.map((place) => {
      const link = document.createElement("a");
      link.href = mapsLink(place);
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = `${place.emoji} ${place.name}`;
      const item = document.createElement("li");
      item.append(link, ` ${place.kind}`);
      return item;
    })
  );
}

$("find").addEventListener("click", find);
$("like").addEventListener("click", () => swipe(true));
$("nope").addEventListener("click", () => swipe(false));
document.addEventListener("keydown", (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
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
