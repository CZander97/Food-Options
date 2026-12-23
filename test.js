// Run with: node test.js
const assert = require("node:assert");
const { parseCSV, slug, toRecipes, shoppingList, averageStars, milesBetween, toPlaces, mapsLink, photoCandidates } = require("./logic.js");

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

const page = {
  url: "http://pokebar.com/", title: "Hai Poké | Columbus", metadata: { "og:image": "/team.jpg" },
  content: "![a](https://x.com/logo.jpg) ![b](https://x.com/menu.jpg) ![c](https://x.com/bowl.jpg) ![d](https://x.com/bowl.jpg) ![e](https://x.com/art.png)",
};
assert.deepEqual(photoCandidates(page, "Hai Poke"), ["https://pokebar.com/team.jpg", "https://x.com/bowl.jpg"]);
assert.deepEqual(photoCandidates(page, "Some Other Diner"), []);
assert.deepEqual(photoCandidates({ ...page, title: "Hai Poke SLOT gacor" }, "Hai Poke"), []);
assert.deepEqual(photoCandidates({ url: page.url }, "Bar"), []);

console.log("All checks passed");
