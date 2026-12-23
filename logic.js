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

const SECTIONS = ["Meat", "Produce", "Dairy", "Bread", "Pantry", "Frozen", "Other"];

// The first match wins, so "Tomato Soup" is Pantry before "tomato" can make it Produce.
const SECTION_WORDS = [
  ["Frozen", /frozen|ice cream|popsicle/],
  ["Bread", /tortilla(?!.*chip)|\bbread(?!.*crumb)|\bbuns?\b|\brolls?\b|bagel|baguette|\bpitas?\b|\bnaan|english muffin|croissant/],
  ["Produce", /bell pepper|green beans?|green chil/],
  ["Pantry", /\bcans?\b|canned|\bbox|\bjar|packet|\bmix\b|soup|sauce|salsa|broth|stock|bouillon|gravy|paste|seasoning|spice|powder|flakes|dried|beans?\b|lentil|rotel|pasta|spaghetti|macaroni|mac and cheese|mac & cheese|noodle|penne|lasagna|ramen|\brice\b|quinoa|\boats?\b|cereal|flour|sugar|cornstarch|baking|yeast|vanilla|\bsalt\b|^(black |white |ground |cayenne )?pepper$|cumin|paprika|oregano|cinnamon|\boil\b|vinegar|ketchup|mustard|mayo|dressing|pickle|olives?\b|syrup|honey|\bjam\b|jelly|peanut butter|almond butter|coconut milk|evaporated|condensed|chips|cracker|crumbs|crouton|stuffing|\bnuts\b|almonds|walnuts|pecans|juice/],
  ["Dairy", /cheese|cheddar|mozzarella|parmesan|provolone|\bfeta|ricotta|milk|cream|\bbutter\b|margarine|yogurt|\beggs?\b|half and half/],
  ["Meat", /beef|steak|sausage|kielbasa|bratwurst|\bbrats?\b|chicken|turkey|pork|bacon|\bham\b|hamburger|hot dog|pepperoni|salami|chorizo|meatball|\blamb|\bribs?\b|brisket|roast|fish|salmon|tuna|tilapia|\bcod\b|shrimp|crab/],
  ["Produce", /onion|potato|tomato|pepper|lettuce|broccoli|asparagus|carrot|celery|garlic|spinach|kale|cabbage|cauliflower|cucumber|zucchini|squash|mushroom|\bcorn\b|\bpeas\b|brussels|radish|\bbeets?\b|eggplant|avocado|guacamole|salad|jalapen|ginger|cilantro|parsley|basil|rosemary|thyme|chives|scallion|shallot|\bleeks?\b|lemon|\blimes?\b|orange|apple|banana|berr(y|ies)|grapes|melon|peach|\bpears?\b|mango|pumpkin|fruit|vegetable|veggie/],
];

function section(item) {
  const name = plain(item).replace(/ \(x\d+\)$/, "");
  return (SECTION_WORDS.find(([, words]) => words.test(name)) || ["Other"])[0];
}

// ["Onion", "Steak"] -> [["Meat", ["Steak"]], ["Produce", ["Onion"]]]. Empty sections are left out.
function bySection(items) {
  return SECTIONS.map((name) => [name, items.filter((item) => section(item) === name)]).filter(([, found]) => found.length);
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

// For the filter. A place can have several types. Big chains are named because the map only calls them fast food.
const FOOD_TYPES = [
  ["Pizza", /pizz/], ["Burgers", /burger|mcdonald|wendy|white castle|hardee|culver|five guys|whataburger/],
  ["Mexican", /mexican|taco|burrito|tex-mex|chipotle|qdoba/],
  ["Asian", /asian|chinese|japanese|sushi|thai|korean|vietnam|ramen|noodle|hibachi|\bpho\b|poke|bamboo/], ["Indian", /indian(?!a)|pakistan|nepal/],
  ["Italian", /italian|pasta/], ["Chicken & wings", /chicken|wings|chick-fil|\bkfc\b|popeyes|raising cane/],
  ["Sandwiches", /sandwich|\bsubs?\b|\bdeli|arby/], ["BBQ & steak", /barbecue|bbq|\brub\b|steak(?! .?n )/],
  ["Seafood", /seafood|fish|long john silver/], ["Mediterranean", /greek(?!'s pizz)|mediterranean|middle eastern|gyro|kebab|falafel|turkish|lebanese/],
  ["Breakfast & diner", /diner|breakfast|brunch|pancake|waffle|bob evans/], ["Bar & grill", /\bbar\b|\bpub\b|gastropub|tavern/],
  ["Fast food", /fast food/],
];

// Shown when a restaurant has no photo of its own: [Wikimedia Commons file, author and license] for each food type.
const EXAMPLE_PHOTOS = {
  "Pizza": ["Pepperoni Pizza from Fellini’s Pizza.jpg", "BullDawg2021, CC BY 4.0"],
  "Burgers": ["Cheeseburger with fries - Massachusetts.jpg", "Daderot, CC0"],
  "Mexican": ["Tacos on a plate.jpg", "Evgeny Krivosheev, Public domain"],
  "Asian": ["Pan Fry Beef Rice Noodles - Stir Fry by CK.jpg", "Andy Li, CC0"],
  "Indian": ["Chicken Curry and Naan 01.jpg", "ノボホショコロトソ, CC BY 4.0"],
  "Italian": ["Meaty Lasagna 8of8 (8736299782).jpg", "Breville USA, CC BY 2.0"],
  "Chicken & wings": ["Buffalo wings-01.jpg", "Clotee Pridgen Allochuku, CC BY 2.0"],
  "Sandwiches": ["City Centre Club Sandwich for room service at Holiday Inn Qingdao City Centre (20191004082448).jpg", "N509FZ, CC BY-SA 4.0"],
  "BBQ & steak": ["Beef ribs on a smoker grill.jpg", "Gatorfan252525, CC BY-SA 4.0"],
  "Seafood": ["Plated grilled fish (cropped).jpg", "pompi, CC0"],
  "Mediterranean": ["2 πιάτα με γύρο 👀.jpg", "Connylikestpn, CC BY-SA 4.0"],
  "Breakfast & diner": ["American Breakfast - Snais's Cafe 2026-01-05.jpg", "Andy Li, CC0"],
  "Bar & grill": ["Pub grub.jpg", "Sean Whitton, CC BY-SA 3.0"],
  "Fast food": ["Cheeseburger and Fries 2.jpg", "Kurt Kaiser, CC0"],
  "American & other": ["Fried Chicken - Plaza Inn.jpg", "HarshLight, CC BY 2.0"],
};

function examplePhoto(place) {
  const [file, author] = EXAMPLE_PHOTOS[foodTypes(place)[0]];
  const page = "https://commons.wikimedia.org/wiki/";
  return {
    url: `${page}Special:FilePath/${encodeURIComponent(file)}?width=960`,
    credit: `Example photo. By ${author}`,
    link: `${page}File:${encodeURIComponent(file)}`,
  };
}

function foodTypes(place) {
  const words = plain(`${place.kind} ${place.name}`);
  const types = FOOD_TYPES.filter(([, match]) => match.test(words)).map(([type]) => type);
  return types.length ? types : ["American & other"];
}

function milesBetween(a, b) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 7918 * Math.asin(Math.sqrt(h));
}

const plain = (text) => (text || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// Two spellings of one restaurant give the same key: "Papa John's Pizza" and "Papa Johns".
function nameKey(name) {
  const key = plain(name).replace(/['’`.]/g, "").replace(/\b(the|and|restaurant|pizza)\b/g, "").replace(/[^a-z0-9]/g, "");
  return key || name.trim().toLowerCase();
}

function foodEmoji(cuisine, name) {
  return (FOOD_EMOJI.find(([words]) => words.test(cuisine || name.toLowerCase())) || [, "🍽️"])[1];
}

// Nearest first. A chain appears once, as its nearest branch.
function nearestOfEach(places) {
  const nearest = new Map();
  for (const p of places.sort((a, b) => a.miles - b.miles)) {
    if (!nearest.has(nameKey(p.name))) nearest.set(nameKey(p.name), p);
  }
  return [...nearest.values()];
}

const isWebsite = (url) => /^https?:\/\//i.test(url);
const capital = (text) => text[0].toUpperCase() + text.slice(1);

// OpenStreetMap search results -> restaurants.
function toPlaces(elements, here) {
  return nearestOfEach(elements.map((e) => {
    const { tags } = e;
    const spot = e.center || e;
    const cuisine = (tags.cuisine || "").toLowerCase();
    const kinds = cuisine.split(";").map((k) => k.trim().replace(/_/g, " ")).filter(Boolean).slice(0, 3);
    const street = [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ");
    return {
      id: `${e.type}/${e.id}`,
      name: tags.name,
      kind: capital(kinds.join(", ") || (tags.amenity === "fast_food" ? "fast food" : "restaurant")),
      emoji: foodEmoji(cuisine, tags.name),
      address: [street, tags["addr:city"]].filter(Boolean).join(", "),
      miles: milesBetween(here, spot),
      lat: spot.lat,
      lon: spot.lon,
      website: [tags.website, tags["contact:website"]].find(isWebsite),
      names: [...new Set([tags.name, tags.brand].filter(Boolean))],
    };
  }));
}

// House number and street name, however the rest is written: "117 Apple St" and "117 N. Apple Street" match.
function doorKey(address) {
  const [, number, street] = plain(address).match(/^(\d+)\S*\s+(?:(?:n|s|e|w|north|south|east|west)\b\.?\s+)?(\w+)/) || [];
  return number && `${number} ${street}`;
}

// Old records linger after a restaurant is replaced. At one address, keep the most current record.
function onePerAddress(places) {
  const kept = [];
  const firstWord = (p) => plain(p.name).match(/[a-z0-9]{4,}/)?.[0];
  for (const p of places.sort((a, b) => b.current - a.current || b.confidence - a.confidence)) {
    const repeat = kept.some((k) => {
      if (milesBetween(k, p) > 0.3) return false;
      if (p.phone && p.phone === k.phone) return true;
      // Two current records with different names can share an address, as in a shopping center.
      return p.door && p.door === k.door && (!p.current || firstWord(p) === firstWord(k));
    });
    if (!repeat) kept.push(p);
  }
  return kept.map(({ current, confidence, phone, door, ...place }) => place);
}

// Checked by someone who lives there, so these beat the map data. Name as Overture spells it, then ZIP code.
const CORRECTIONS = {
  "Indy Gyros 46140": "open",
  "Smash’d Midwest Burgers Greenfield 46140": "open",
  "Vino A Wine Bistro 46140": "closed",
  "Atomic Wings 46140": "closed",
  "Mi Casa Mexican Restaurant 46140": "closed",
  "Jim Dandy Family Restaurant 46140": "closed",
  "All About The Q 46140": "closed",
};

// Photos picked by hand where the automatic search finds none, or a logo. "File:" is Wikimedia Commons, null is no photo.
const PHOTO_FIXES = {
  "Leo's Eatery 46140": "https://yourleos.com/wp-content/uploads/2019/06/WhonPhoto_Leos20190410-13770-copy-1024x683.jpg",
  "Pizza King 46140": "https://www.pizzaking.com/assets/PizzaKing_Pizza-Homepage.jpg",
  "China Inn Restaurant 46140": "https://www.chinainngf.com/wp-content/uploads/chinainngf.com/2023/09/Gallery__E4_B8_AD_E9_A4_90_11.jpg",
  "Hometown Classic Pizza 46140": "https://static.spotapps.co/website_images/ab_websites/114314_website/catering.jpg",
  "Wings Etc. 46140": "https://wingsetc.com/wp-content/webp-express/webp-images/uploads/2022/01/BurgerFriesBeer_Update.png.webp",
  "Carnegie's A Place To Eat 46140": "File:Greenfield Carnegie Library.jpg",
  "Bamboo Garden Buffet 46140": null, // The listed website belongs to a plant nursery.
};

// Chains whose Wikidata entry has no usable photo, by nameKey.
const CHAIN_PHOTOS = {
  hardees: "File:Hardee's fast-food restaurant in Franklin, North Carolina.jpg",
  tacobell: "File:New Taco Bell Miami (27866610076).jpg",
  papajohns: "File:A Papa John's pizza restaurant in Asheville, North Carolina 03.jpg",
  burgerking: "File:Burger King restaurant in Clemmons, NC, at night.jpg",
  dominos: "File:Pitsa. Domino's pizza.jpg",
  firehousesubs: "File:Firehouse Subs 1.jpg",
  littlecaesars: "File:Little Caesars on Lafayette Street, Tallahassee, Florida.jpg",
  bobevans: "File:Bob Evans, Holland, Michigan (2641971605).jpg",
  steaknshake: "File:Steak 'n Shake, Portage, Indiana, 2021.jpg",
  greekspizzeria: "File:Greek's Pizzeria - Zionsville - May 2018 - INvets 03.jpg",
};

// Overture Maps points -> restaurants. Leaves out shops, coffee, dessert and plain bars, closed places, and doubtful records.
function overturePlaces(points, here, miles) {
  const places = [];
  for (const point of points) {
    const away = milesBetween(here, point);
    if (away > miles || !/"food_and_drink"/.test(point.get("taxonomy"))) continue;
    const { primary, hierarchy } = JSON.parse(point.get("taxonomy"));
    const food = hierarchy.some((k) => /^(restaurant|casual_eatery|sports_bar|pub)$/.test(k));
    if (!food || hierarchy.some((k) => /^(bakery|dessert_shop|candy_store)$/.test(k))) continue;
    const list = (field) => JSON.parse(point.get(field) || "[]");
    // Meta and AllThePlaces are refreshed monthly. Foursquare is mostly closed places. The rest are good only when rated highly.
    const name = point.get("@name");
    const { freeform, locality, postcode } = list("addresses")[0] || {};
    const label = `${name} ${postcode?.slice(0, 5)}`;
    const known = CORRECTIONS[label];
    const source = list("sources").find((s) => !s.property)?.dataset;
    const current = known === "open" || /^(meta|AllThePlaces)$/i.test(source);
    const confidence = point.get("confidence");
    const doubtful = /closed/.test(point.get("operating_status")) || /foursquare/i.test(source) || confidence < (current ? 0.75 : 0.93);
    if (known === "closed" || (doubtful && known !== "open")) continue;
    if (!name || !freeform || /\b(smoothies?|juice|drinks|coffee|donuts?|nutrition)\b|^casey['’]?s$/i.test(name)) continue;
    const type = primary.replace(/_restaurant$/, "");
    const generic = /^(restaurant|fast_food|casual_eatery)$/.test(type);
    // Some records are the company that owns a restaurant, not the restaurant.
    if (generic && /\b(inc|llc|corp|management|associates|holdings|enterprises)\b/i.test(name)) continue;
    const brand = JSON.parse(point.get("brand") || "{}").names?.primary;
    const website = list("websites").find(isWebsite);
    const fix = PHOTO_FIXES[label];
    places.push({
      id: point.get("id"),
      name: name.replace(/,? (llc|inc)\.?$/i, ""),
      kind: capital(type.replace(/_/g, " ")),
      emoji: foodEmoji(generic ? "" : type, name),
      address: [freeform, locality].filter(Boolean).join(", "),
      miles: away,
      lat: point.lat,
      lon: point.lon,
      website,
      names: [...new Set([name, brand].filter(Boolean))],
      ...(fix?.startsWith("File:") && { file: fix }),
      ...(fix?.startsWith("https:") && { photo: { url: fix, credit: "Photo from the restaurant's website", link: website } }),
      ...(fix === null && { photo: null }),
      current,
      confidence,
      phone: list("phones")[0],
      door: doorKey(freeform),
    });
  }
  return nearestOfEach(onePerAddress(places));
}

// The two map sources number places differently, so a like is recognized by its name and spot.
// One source often has a longer name: "Popeyes" and "Popeyes Louisiana Kitchen".
function samePlace(a, b) {
  const [one, two] = [nameKey(a.name), nameKey(b.name)];
  return (one.startsWith(two) || two.startsWith(one)) && milesBetween(a, b) < 0.3;
}

// Google Maps has the photos, reviews and hours that OpenStreetMap lacks.
function mapsLink(place) {
  const where = place.address || `${place.lat},${place.lon}`;
  return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(`${place.name} ${where}`);
}

// Pictures on a restaurant's website that are likely to be photos of it, best first.
// page: what the r.jina.ai page reader returns.
function photoCandidates(page, name) {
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

// Slices run clockwise from the top, where the pointer is. Returns the clockwise turn, in degrees, that puts
// the winning slice under the pointer. spot: how far into the slice to stop, from 0 to 1.
function wheelStop(count, winner, spot) {
  return 360 - ((winner + spot) * 360) / count;
}

if (typeof module !== "undefined") {
  module.exports = { parseCSV, slug, toRecipes, shoppingList, section, bySection, averageStars, starCount, milesBetween, toPlaces, overturePlaces, samePlace, foodTypes, FOOD_TYPES, examplePhoto, CHAIN_PHOTOS, mapsLink, photoCandidates, wheelStop };
}
