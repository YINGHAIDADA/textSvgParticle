import { experimentPath, experiments } from "./experiments";

const previews = import.meta.glob<string>("../experiments/*/preview.svg", {
  eager: true,
  import: "default",
  query: "?url",
});

const grid = document.querySelector<HTMLUListElement>("#experiment-grid")!;
const template = document.querySelector<HTMLTemplateElement>("#experiment-card")!;
const count = document.querySelector<HTMLParagraphElement>("#experiment-count")!;

count.textContent = `${experiments.length} 项实验`;

const cards = experiments.map((experiment, index) => {
  const card = template.content.cloneNode(true) as DocumentFragment;
  const link = card.querySelector<HTMLAnchorElement>(".experiment-card")!;
  const title = card.querySelector("h3")!;
  const description = card.querySelector(".experiment-description")!;
  const tags = card.querySelector(".experiment-tags")!;

  link.href = `${import.meta.env.BASE_URL}${experimentPath(experiment.slug)}`;
  title.id = `${experiment.slug}-title`;
  description.id = `${experiment.slug}-description`;
  link.setAttribute("aria-labelledby", title.id);
  link.setAttribute("aria-describedby", description.id);
  title.textContent = experiment.title;
  description.textContent = experiment.description;
  card.querySelector(".experiment-index")!.textContent = `EXP / ${String(index + 1).padStart(2, "0")}`;

  for (const tag of experiment.tags) {
    const item = document.createElement("li");
    item.textContent = tag;
    tags.append(item);
  }

  const preview = previews[`../${experimentPath(experiment.slug)}preview.svg`];
  if (preview) {
    const image = document.createElement("img");
    image.src = preview;
    image.alt = "";
    card.querySelector(".experiment-preview")!.append(image);
  }
  return card;
});

grid.replaceChildren(...cards);
