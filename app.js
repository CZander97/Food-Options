const SHEET_URL =
  "https://docs.google.com/spreadsheets/d/e/2PACX-1vQ0OVWApNpRB-9CuzWu_R0YVJ8Rq1H2cD3OAxUcCfyvoOSYJIFdy_kLQkwqUas9a9onQmbfafBwXbjn/pub?gid=0&single=true&output=csv";
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const OTHER = { "N/A": "–", Takeout: "🥡", "Eating Out": "🍽️" };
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

function buildWeek() {
  $("week").replaceChildren(
    ...DAYS.map((day, i) => {
      const card = $("day-template").content.cloneNode(true).firstElementChild;
      const name = card.querySelector(".day-name");
      const meal = card.querySelector(".meal");
      name.textContent = day;
      name.id = `day-${i}`;
      meal.id = `meal-${i}`;
      meal.setAttribute("aria-labelledby", `${name.id} ${meal.id}`);
      meal.addEventListener("click", () => openPicker(i));
      showPick(card, week[i]);
      return card;
    })
  );
}

function showPick(card, pick) {
  const recipe = recipes.find((r) => r.name === pick);
  card.classList.toggle("cooking", Boolean(recipe));
  card.querySelector(".meal").textContent = pick;
  card.querySelector(".stars").textContent = recipe ? recipe.stars : "";
  const box = card.querySelector(".picture");
  if (recipe) showPhoto(box, recipe);
  else box.textContent = OTHER[pick];
}

let pickingDay = 0;

function openPicker(day) {
  pickingDay = day;
  $("picker-title").textContent = `${DAYS[day]} dinner`;
  for (const button of $("picker").querySelectorAll("[data-pick]")) {
    const picked = button.dataset.pick === week[day];
    button.setAttribute("aria-pressed", picked);
    button.closest(".clay").classList.toggle("picked", picked);
  }
  $("picker").showModal();
  $("picker").querySelector(".dialog-body").scrollTop = 0;
}

function choose(pick) {
  week[pickingDay] = pick;
  save();
  showPick($("week").children[pickingDay], pick);
  showList();
  $("picker").close();
}

function showPhoto(box, recipe) {
  const img = new Image();
  img.alt = "";
  img.onerror = () => (box.textContent = "🍲");
  img.src = recipe.image;
  box.replaceChildren(img);
}

function buildPicker() {
  $("other-list").replaceChildren(
    ...Object.entries(OTHER).map(([name, emoji]) => {
      const button = $("other-template").content.cloneNode(true).firstElementChild;
      button.querySelector(".emoji").textContent = emoji;
      button.querySelector(".name").textContent = name;
      return pickable(button, name);
    })
  );
  const easiestFirst = [...recipes].sort((a, b) => starCount(a) - starCount(b));
  $("recipe-list").replaceChildren(
    ...easiestFirst.map((recipe) => {
      const card = $("recipe-template").content.cloneNode(true).firstElementChild;
      showPhoto(card.querySelector(".picture"), recipe);
      const button = card.querySelector("button");
      button.textContent = recipe.name;
      pickable(button, recipe.name);
      card.querySelector(".stars").textContent = recipe.stars;
      card.querySelector("ul").append(...recipe.ingredients.map(listItem));
      return card;
    })
  );
}

function pickable(button, name) {
  button.dataset.pick = name;
  button.addEventListener("click", () => choose(name));
  return button;
}

function showAverage() {
  const average = averageStars(week, recipes);
  const text = average === null ? "" : String(Math.round(average * 10) / 10);
  // The gold row is trimmed to the average. The empty row behind it always shows all five.
  $("average").querySelector(".stars").style.clipPath = `inset(0 ${100 - (average || 0) * 20}% 0 0)`;
  $("average").querySelector(".number").textContent = text;
  $("average").setAttribute("aria-label", text ? `Average difficulty: ${text} out of 5 stars` : "Average difficulty: no recipes picked");
}

function listItem(text) {
  const li = document.createElement("li");
  li.textContent = text;
  return li;
}

function showList() {
  const items = shoppingList(week, recipes);
  $("list").replaceChildren(
    ...bySection(items).flatMap(([name, found]) => {
      const title = document.createElement("h3");
      title.textContent = name;
      const list = document.createElement("ul");
      list.replaceChildren(...found.map(listItem));
      return [title, list];
    })
  );
  $("empty").hidden = items.length > 0;
  $("copy-list").disabled = items.length === 0;
  showAverage();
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

$("copy-list").addEventListener("click", () => {
  const sections = bySection(shoppingList(week, recipes));
  copy(sections.map(([name, found]) => [name.toUpperCase(), ...found].join("\n")).join("\n\n"), "Shopping list");
});
$("copy-week").addEventListener("click", () => copy(DAYS.map((d, i) => `${d}: ${week[i]}`).join("\n"), "Week plan"));
// The dialog's own box is covered by its content, so a click landing on it is a click outside.
$("picker").addEventListener("click", (e) => e.target === $("picker") && $("picker").close());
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
  buildPicker();
  showList();
}

$("retry").addEventListener("click", start);
start();
