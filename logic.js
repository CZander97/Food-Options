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

if (typeof module !== "undefined") module.exports = { parseCSV, slug, toRecipes, shoppingList, averageStars, starCount };
