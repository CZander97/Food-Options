// Pure functions, no page access, so test.js can run them in Node.

// Sheet cells contain line breaks and commas inside quotes, so splitting on "," is not enough.
function parseCSV(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// "Tacos (Beef)" -> "tacos-beef"
function slug(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function toRecipes(csv) {
  const [head = [], ...rows] = parseCSV(csv);
  const col = (name) => head.findIndex((h) => h.trim().toLowerCase() === name);
  const [name, stars, items, image] = ["recipe", "difficulty", "ingredients", "image"].map(col);
  if (name < 0 || items < 0) throw new Error("The sheet needs Recipe and Ingredients columns.");
  return rows
    .filter((r) => (r[name] || "").trim())
    .map((r) => {
      const file = (r[image] || "").trim() || slug(r[name]) + ".jpg";
      return {
        name: r[name].trim(),
        stars: (r[stars] || "").trim(),
        ingredients: (r[items] || "").split("\n").map((s) => s.trim()).filter(Boolean),
        image: /^https?:\/\//i.test(file) ? file : "images/" + file,
      };
    });
}

// picks: one recipe name (or "Takeout" etc.) per day. Anything that is not a recipe adds nothing.
function shoppingList(picks, recipes) {
  const found = new Map();
  for (const pick of picks) {
    const recipe = recipes.find((r) => r.name === pick);
    for (const item of recipe ? recipe.ingredients : []) {
      const key = item.toLowerCase();
      const entry = found.get(key) || { name: item, count: 0 };
      entry.count++;
      found.set(key, entry);
    }
  }
  return [...found.values()].map((e) => (e.count > 1 ? `${e.name} (x${e.count})` : e.name));
}

// Average difficulty of the recipes picked this week. Days without a rated recipe don't count. null if none.
function averageStars(picks, recipes) {
  const counts = picks
    .map((pick) => recipes.find((r) => r.name === pick))
    .map((recipe) => (recipe ? starCount(recipe) : 0))
    .filter(Boolean);
  return counts.length ? counts.reduce((a, b) => a + b) / counts.length : null;
}

function starCount(recipe) {
  return recipe.stars.split("⭐").length - 1;
}

// Matched against the listed cuisine, or the name if none is listed. First match wins, so specific foods come first.
const FOOD_EMOJI = [
  [/pizza/, "🍕"], [/burger/, "🍔"], [/burrito/, "🌯"], [/mexican|taco|tex-mex/, "🌮"], [/sushi|japanese/, "🍣"],
  [/ramen|noodle|vietnamese|\bpho\b/, "🍜"], [/wings|chicken/, "🍗"], [/hot_dog|german/, "🌭"], [/bagel/, "🥯"],
  [/sandwich|\bsub(s|way)?\b|\bdeli\b/, "🥪"], [/barbecue|bbq|korean/, "🍖"], [/steak|brazilian|argentin/, "🥩"], [/seafood|fish/, "🦐"],
  [/indian|curry|thai|nepal/, "🍛"], [/pasta|italian/, "🍝"], [/chinese/, "🥡"], [/asian/, "🥢"],
  [/greek|mediterranean|middle_eastern|kebab|gyro|falafel|lebanese|turkish/, "🥙"], [/donut/, "🍩"],
  [/ice_cream|frozen_yogurt/, "🍦"], [/breakfast|pancake|diner/, "🥞"], [/coffee/, "☕"], [/bakery|french|pastry/, "🥐"],
  [/salad|vegan|vegetarian/, "🥗"], [/american/, "🍟"],
];

function milesBetween(a, b) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 7918 * Math.asin(Math.sqrt(h));
}

// OpenStreetMap search results -> restaurants, nearest first. A chain appears once, as its nearest branch.
function toPlaces(elements, here) {
  const nearest = new Map();
  elements
    .map((e) => {
      const { tags } = e;
      const spot = e.center || e;
      const cuisine = (tags.cuisine || "").toLowerCase();
      const kinds = cuisine.split(";").map((k) => k.trim().replace(/_/g, " ")).filter(Boolean).slice(0, 3);
      const kind = kinds.join(", ") || (tags.amenity === "fast_food" ? "fast food" : "restaurant");
      const street = [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ");
      return {
        id: `${e.type}/${e.id}`,
        name: tags.name,
        kind: kind[0].toUpperCase() + kind.slice(1),
        emoji: (FOOD_EMOJI.find(([words]) => words.test(cuisine || tags.name.toLowerCase())) || [, "🍽️"])[1],
        address: [street, tags["addr:city"]].filter(Boolean).join(", "),
        miles: milesBetween(here, spot),
        lat: spot.lat,
        lon: spot.lon,
        website: [tags.website, tags["contact:website"]].find((url) => /^https?:\/\//i.test(url)),
        brand: tags["brand:wikidata"],
      };
    })
    .sort((a, b) => a.miles - b.miles)
    .forEach((p) => {
      const key = p.name.trim().toLowerCase();
      if (!nearest.has(key)) nearest.set(key, p);
    });
  return [...nearest.values()];
}

// Google Maps has the photos, reviews and hours that OpenStreetMap lacks.
function mapsLink(place) {
  const where = place.address || `${place.lat},${place.lon}`;
  return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(`${place.name} ${where}`);
}

// Pictures on a restaurant's website that are likely to be photos of it, best first.
// page: what the r.jina.ai page reader returns.
function photoCandidates(page, name) {
  const plain = (text) => (text || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const meta = page.metadata || {};
  const shared = [meta["og:image"], meta["twitter:image"]].filter(Boolean);
  const about = plain([page.title, page.description, meta["og:site_name"], meta["og:title"]].join(" "));
  // Closed restaurants lose their web address to other owners, often gambling sites. Skip pages that don't name the restaurant.
  const words = (plain(name).match(/[a-z0-9]{3,}/g) || []).filter((w) => !/^(the|and|restaurant|kitchen|grill|cafe|bar)$/.test(w));
  if (words.length && !words.some((w) => about.includes(w))) return [];
  if (/slot|casino|togel|judi|gacor|poker/.test(about + shared.join(" ").toLowerCase())) return [];

  const inPage = [...(page.content || "").matchAll(/!\[[^\]]*\]\((https?:\/\/[^\s)]+)/g)]
    .map((match) => match[1])
    .filter((url) => /\.(jpe?g|webp)/i.test(url) && !/menu|coupon|gift|card|badge|banner|modal|doordash|grubhub|uber/i.test(url));
  const urls = [...shared, ...inPage]
    .filter((url) => !/logo|icon|placeholder|construction|instagram|facebook|\.(svg|gif)/i.test(url))
    .map((url) => {
      try { return new URL(url, page.url).href.replace(/^http:/, "https:"); } catch { return ""; }
    })
    .filter((url) => url.startsWith("https:"));
  return [...new Set(urls)].slice(0, 3);
}

if (typeof module !== "undefined") {
  module.exports = { parseCSV, slug, toRecipes, shoppingList, averageStars, starCount, milesBetween, toPlaces, mapsLink, photoCandidates };
}
