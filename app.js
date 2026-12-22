const SHEET_URL =
  "https://docs.google.com/spreadsheets/d/e/2PACX-1vQ0OVWApNpRB-9CuzWu_R0YVJ8Rq1H2cD3OAxUcCfyvoOSYJIFdy_kLQkwqUas9a9onQmbfafBwXbjn/pub?gid=0&single=true&output=csv";
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const OTHER = { "N/A": "➖", Takeout: "🥡", "Eating Out": "🍽️" };
const SAVED = "week-plan";

const $ = (id) => document.getElementById(id);
let recipes = [];
let week = load();

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED));
    if (Array.isArray(saved) && saved.length === 7) return saved;
  } catch {}
  return DAYS.map(() => "N/A");
}

// Recipes under one heading per difficulty, easiest first. The heading carries the stars because
// a recipe name plus four stars gets cut off in a phone-width dropdown.
function recipeGroups() {
  const levels = [...new Set(recipes.map((r) => r.stars))].sort((a, b) => a.length - b.length);
  return levels.map((stars) => {
    const group = document.createElement("optgroup");
    group.label = stars || "Not rated";
    group.append(...recipes.filter((r) => r.stars === stars).map((r) => new Option(r.name)));
    return group;
  });
}

function buildWeek() {
  $("week").replaceChildren(
    ...DAYS.map((day, i) => {
      const card = $("day-template").content.cloneNode(true).firstElementChild;
      const select = card.querySelector("select");
      const label = card.querySelector("label");
      label.textContent = day;
      label.htmlFor = select.id = "day-" + i;

      select.append(...Object.keys(OTHER).map((o) => new Option(o)), ...recipeGroups());

      select.value = week[i];
      select.addEventListener("change", () => {
        week[i] = select.value;
        save();
        showPick(card, week[i]);
        showList();
      });
      showPick(card, week[i]);
      return card;
    })
  );
}

function showPick(card, pick) {
  const recipe = recipes.find((r) => r.name === pick);
  card.classList.toggle("cooking", Boolean(recipe));
  card.querySelector(".stars").textContent = recipe ? recipe.stars : "";
  const box = card.querySelector(".picture");
  if (recipe) showPhoto(box, recipe);
  else box.textContent = OTHER[pick];
}

function showPhoto(box, recipe) {
  const img = new Image();
  img.alt = "";
  img.onerror = () => (box.textContent = "🍲");
  img.src = recipe.image;
  box.replaceChildren(img);
}

function buildRecipes() {
  $("recipe-list").replaceChildren(
    ...recipes.map((recipe) => {
      const card = $("recipe-template").content.cloneNode(true).firstElementChild;
      showPhoto(card.querySelector(".picture"), recipe);
      card.querySelector("h3").textContent = recipe.name;
      card.querySelector(".stars").textContent = recipe.stars;
      card.querySelector("ul").append(...recipe.ingredients.map(listItem));
      return card;
    })
  );
}

function listItem(text) {
  const li = document.createElement("li");
  li.textContent = text;
  return li;
}

function showList() {
  const items = shoppingList(week, recipes);
  $("list").replaceChildren(...items.map(listItem));
  $("empty").hidden = items.length > 0;
  $("copy-list").disabled = items.length === 0;
}

function save() {
  try { localStorage.setItem(SAVED, JSON.stringify(week)); } catch {}
}

async function copy(text, what) {
  try {
    await navigator.clipboard.writeText(text);
    say(`${what} copied. Paste it into Notes.`);
  } catch {
    say("Copying was blocked. Press and hold the text to copy it.");
  }
}

let timer;
function say(message) {
  $("status").textContent = message;
  clearTimeout(timer);
  timer = setTimeout(() => ($("status").textContent = ""), 4000);
}

$("copy-list").addEventListener("click", () => copy(shoppingList(week, recipes).join("\n"), "Shopping list"));
$("copy-week").addEventListener("click", () => copy(DAYS.map((d, i) => `${d}: ${week[i]}`).join("\n"), "Week plan"));
$("open-recipes").addEventListener("click", () => $("recipes").showModal());
// The dialog's own box is covered by its content, so a click landing on it is a click outside.
$("recipes").addEventListener("click", (e) => e.target === $("recipes") && $("recipes").close());
$("clear").addEventListener("click", () => {
  if (!confirm("Clear the whole week?")) return;
  week = DAYS.map(() => "N/A");
  save();
  buildWeek();
  showList();
});

async function start() {
  $("retry").hidden = true;
  $("loading").textContent = "Loading recipes…";
  try {
    const res = await fetch(SHEET_URL);
    if (!res.ok) throw new Error(`Google Sheets answered ${res.status}.`);
    recipes = toRecipes(await res.text());
  } catch (err) {
    $("loading").textContent = `Could not load your recipes. ${err.message}`;
    $("retry").hidden = false;
    return;
  }
  // A recipe renamed or removed in the sheet can't stay picked.
  week = week.map((p) => (p in OTHER || recipes.some((r) => r.name === p) ? p : "N/A"));
  $("loading").textContent = "";
  $("planner").hidden = false;
  buildWeek();
  buildRecipes();
  showList();
}

$("retry").addEventListener("click", start);
start();
