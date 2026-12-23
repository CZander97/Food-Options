// Run with: node test.js
const assert = require("node:assert");
const { parseCSV, slug, toRecipes, shoppingList, section, bySection, averageStars, milesBetween, toPlaces, overturePlaces, samePlace, foodTypes, FOOD_TYPES, examplePhoto, mapsLink, photoCandidates, wheelStop } = require("./logic.js");
const { tileId, decodeTile, tilesAround } = require("./overture.js");

// Whatever slice wins, the wheel stops with that slice under the pointer at the top.
for (const count of [1, 2, 3, 5, 22, 60]) {
  for (let winner = 0; winner < count; winner++) {
    for (const spot of [0.15, 0.5, 0.85]) {
      const atPointer = (360 - wheelStop(count, winner, spot)) % 360;
      assert.equal(Math.floor(atPointer / (360 / count)), winner);
    }
  }
}

assert.deepEqual(parseCSV('a,"b, ""c""\nd"\r\ne,f'), [["a", 'b, "c"\nd'], ["e", "f"]]);
assert.equal(slug("Tacos (Beef)"), "tacos-beef");

const recipes = toRecipes(
  'Recipe,Difficulty,Ingredients,Image\n' +
  'Chili,⭐⭐,"Ground Beef\nOnion \n",\n' +
  'Tacos (Beef),⭐⭐,"ground beef\nSalsa",https://example.com/t.jpg\n' +
  ',,,\n'
);
assert.equal(recipes.length, 2);
assert.equal(recipes[0].image, "images/chili.jpg");
assert.equal(recipes[1].image, "https://example.com/t.jpg");

assert.deepEqual(
  shoppingList(["Chili", "Takeout", "Tacos (Beef)", "N/A", "Chili"], recipes),
  ["Ground Beef (x3)", "Onion (x2)", "Salsa"]
);
assert.deepEqual(shoppingList(["N/A", "Eating Out"], recipes), []);

const sections = {
  Meat: "Chicken Breast, Ground Beef, Italian Sausage, Kielbasa, Steak (x2), Shrimp",
  Produce: "Asparagus, Bell Pepper, Broccoli, Lettuce, Little Potatoes, Onion (x3), Potatoes, Green Beans, Eggplant, Butternut Squash, Jalapeños",
  Dairy: "Cheese, Mexican Cheese, Sour Cream, Butter, Eggs, Pepper Jack Cheese",
  Bread: "Bread, Tortillas, Flour Tortillas, Hamburger Buns",
  Pantry: "Black Beans, Mac and Cheese box, Pasta, Pasta Sauce, Red Beans, Rotel, Salsa, Spices, Tomato Soup, Black Pepper (x2), Tortilla Chips, Chicken Broth, Garlic Powder, Peanut Butter, Breadcrumbs, Rice",
  Frozen: "Frozen Chicken Nuggets",
  Other: "Paper Towels",
};
for (const [name, items] of Object.entries(sections)) for (const item of items.split(", ")) assert.equal(section(item), name, item);
assert.deepEqual(bySection(["Onion (x2)", "Steak", "Salsa", "Potatoes"]), [["Meat", ["Steak"]], ["Produce", ["Onion (x2)", "Potatoes"]], ["Pantry", ["Salsa"]]]);

const rated = [{ name: "Easy", stars: "⭐" }, { name: "Hard", stars: "⭐⭐⭐⭐" }, { name: "Unrated", stars: "" }];
assert.equal(averageStars(["Easy", "Hard", "Takeout", "N/A", "Unrated"], rated), 2.5);
assert.equal(averageStars(["Takeout", "N/A"], rated), null);

assert.throws(() => toRecipes("Wrong,Headers\n1,2"));

const here = { lat: 40, lon: -83 };
assert.ok(Math.abs(milesBetween(here, { lat: 41, lon: -83 }) - 69.1) < 0.2);
const places = toPlaces([
  { type: "way", id: 1, center: { lat: 40.02, lon: -83 }, tags: { amenity: "fast_food", name: "Burger Hut" } },
  { type: "node", id: 2, lat: 40.01, lon: -83, tags: { amenity: "fast_food", name: "burger hut", cuisine: "burger;hot_dog" } },
  { type: "node", id: 3, lat: 40.001, lon: -83, tags: { amenity: "restaurant", name: "Joe & Co", "addr:housenumber": "5", "addr:street": "Main St", "addr:city": "Town" } },
  { type: "node", id: 4, lat: 40.03, lon: -83, tags: { amenity: "restaurant", name: "Suburban Pizza" } },
], here);
assert.deepEqual(places.map((p) => [p.id, p.kind, p.emoji]), [["node/3", "Restaurant", "🍽️"], ["node/2", "Burger, hot dog", "🍔"], ["node/4", "Restaurant", "🍕"]]);
assert.ok(mapsLink(places[0]).endsWith("query=Joe%20%26%20Co%205%20Main%20St%2C%20Town"));
assert.ok(mapsLink(places[1]).endsWith("query=burger%20hut%2040.01%2C-83"));

const point = (name, hierarchy, more = {}) => {
  const fields = { "@name": name, id: name, taxonomy: JSON.stringify({ primary: hierarchy.at(-1), hierarchy: ["food_and_drink", ...hierarchy] }), confidence: 0.99, sources: '[{"property":"","dataset":"meta"}]', addresses: `[{"freeform":"${name.length} ${name} St"}]`, ...more };
  return { lat: 40.01, lon: -83, get: (field) => fields[field], ...more.at };
};
const found = overturePlaces([
  point("Papa Johns", ["restaurant", "pizza_restaurant"], { websites: '["https://papajohns.com"]', addresses: '[{"freeform":"1 Main St","locality":"Town"}]', brand: '{"names":{"primary":"Papa John\'s Pizza"}}' }),
  point("Papa John's Pizza", ["restaurant", "pizza_restaurant"], { at: { lat: 40.02 } }),
  point("Wing Bar", ["alcoholic_beverage_venue", "bar", "sports_bar"], { at: { lat: 40.03 } }),
  point("Subs", ["casual_eatery", "sandwich_shop"], { at: { lat: 40.04 } }),
  point("Donuts", ["casual_eatery", "dessert_shop", "donut_shop"]),
  point("Beans", ["non_alcoholic_beverage_venue", "coffee_shop"]),
  point("Gone", ["restaurant"], { operating_status: "permanently_closed" }),
  point("Doubtful", ["restaurant"], { confidence: 0.4 }),
  point("H&N Management Inc", ["restaurant"]),
  point("Far", ["restaurant"], { at: { lat: 41 } }),
  { lat: 40, lon: -83, get: () => undefined },
], here, 5);
assert.deepEqual(found.map((p) => [p.name, p.kind, p.emoji]), [["Papa Johns", "Pizza", "🍕"], ["Wing Bar", "Sports bar", "🍽️"], ["Subs", "Sandwich shop", "🥪"]]);
const from = (dataset) => ({ sources: JSON.stringify([{ property: "", dataset }]) });
const at = (street) => ({ addresses: JSON.stringify([{ freeform: street }]) });
const phone = { phones: '["+15551234567"]' };
const names = (points) => overturePlaces(points, here, 5).map((p) => p.name).sort();
// Replaced restaurants, a second name for one restaurant, and things that aren't restaurants.
assert.deepEqual(names([
  point("Old Steakhouse", ["restaurant"], { ...from("Microsoft"), ...at("1585 North State Street") }),
  point("New Italian", ["restaurant"], at("1585 N. State St")),
  point("Mall Tacos", ["restaurant"], at("1585 N State St Suite 4")),
  point("Mall Tacos and Wings", ["restaurant"], { ...at("1585 N State St"), confidence: 0.8 }),
  point("Tavern", ["restaurant"], { ...phone, ...at("9 Elm St") }),
  point("Ro's Bar", ["restaurant"], { ...phone, confidence: 0.9, ...at("11 Elm St") }),
  point("Stale", ["restaurant"], from("Foursquare")),
  point("Shaky", ["restaurant"], { ...from("BrightQuery"), confidence: 0.92 }),
  point("Solid", ["restaurant"], { ...from("BrightQuery"), confidence: 0.95 }),
  point("No Address", ["restaurant"], { addresses: undefined }),
  point("Smoothie Queen", ["casual_eatery", "fast_food_restaurant"]),
  point("El Mariachi LLC", ["restaurant", "mexican_restaurant"]),
]), ["El Mariachi", "Mall Tacos", "New Italian", "Solid", "Tavern"]);
// Corrections beat the map data, but only in their own ZIP code.
const zip = (postcode) => ({ addresses: JSON.stringify([{ freeform: "1 Oak St", postcode }]) });
assert.deepEqual(names([point("Indy Gyros", ["restaurant"], { ...from("Foursquare"), ...zip("46140-1234") }), point("Atomic Wings", ["restaurant"], zip("46140"))]), ["Indy Gyros"]);
assert.deepEqual(names([point("Indy Gyros", ["restaurant"], { ...from("Foursquare"), ...zip("43215") }), point("Atomic Wings", ["restaurant"], zip("43215"))]), ["Atomic Wings"]);
assert.equal(found[0].address, "1 Main St, Town");
assert.equal(found[0].website, "https://papajohns.com");
assert.deepEqual(found[0].names, ["Papa Johns", "Papa John's Pizza"]);
assert.ok(samePlace(places[0], { name: "joe & co.", lat: 40.002, lon: -83 }));
assert.ok(samePlace(places[0], { name: "Joe & Company", lat: 40.001, lon: -83 }));
assert.ok(!samePlace(places[0], { name: "Joe & Co", lat: 40.1, lon: -83 }));
assert.ok(!samePlace(places[0], { name: "Suburban Pizza", lat: 40.001, lon: -83 }));

const types = (name, kind) => foodTypes({ name, kind });
assert.deepEqual(types("Taco Bell", "Fast food"), ["Mexican", "Fast food"]);
assert.deepEqual(types("Buffalo Wild Wings", "Sports bar"), ["Chicken & wings", "Bar & grill"]);
assert.deepEqual(types("Steak 'n Shake", "Burger"), ["Burgers"]);
assert.deepEqual(types("Indiana Grill", "Restaurant"), ["American & other"]);
assert.deepEqual(types("Greek's Pizzeria", "Pizza"), ["Pizza"]);
// Every food type has an example photo.
for (const kind of [...FOOD_TYPES.map(([type]) => type), "Restaurant"]) assert.match(examplePhoto({ name: "", kind }).url, /\.jpg\?width=960$/, kind);
assert.match(examplePhoto({ name: "Don Rigo Mexican Bar & Grill", kind: "Mexican" }).url, /Tacos/);

// Square numbers from the PMTiles specification.
assert.deepEqual([[0, 0, 0], [1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 0], [2, 0, 0], [12, 3423, 1763]].map((t) => tileId(...t)), [0, 1, 2, 3, 4, 5, 19078479]);
assert.equal(tilesAround({ lat: 0.001, lon: 0.001 }, 0.001, 14).length, 1);
// One layer holding one point in the middle of the world, with the field a = "b".
const layer = [0x12, 13, 0x12, 2, 0, 0, 0x18, 1, 0x22, 5, 9, 0x80, 0x20, 0x80, 0x20, 0x1a, 1, 0x61, 0x22, 3, 0x0a, 1, 0x62];
const [middle] = decodeTile(new Uint8Array([0x1a, layer.length, ...layer]), 0, 0, 0);
assert.deepEqual([middle.lat, middle.lon, middle.get("a"), middle.get("c")], [0, 0, "b", undefined]);

const page = {
  url: "http://pokebar.com/", title: "Hai Poké | Columbus", metadata: { "og:image": "/team.jpg" },
  content: "![a](https://x.com/logo.jpg) ![b](https://x.com/menu.jpg) ![c](https://x.com/bowl.jpg) ![d](https://x.com/bowl.jpg) ![e](https://x.com/art.png)",
};
assert.deepEqual(photoCandidates(page, "Hai Poke"), ["https://pokebar.com/team.jpg", "https://x.com/bowl.jpg"]);
assert.deepEqual(photoCandidates(page, "Some Other Diner"), []);
assert.deepEqual(photoCandidates({ ...page, title: "Hai Poke SLOT gacor" }, "Hai Poke"), []);
assert.deepEqual(photoCandidates({ url: page.url }, "Bar"), []);

console.log("All checks passed");
