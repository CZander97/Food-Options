// Run with: node test.js
const assert = require("node:assert");
const { parseCSV, slug, toRecipes, shoppingList, averageStars } = require("./logic.js");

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

console.log("All checks passed");
