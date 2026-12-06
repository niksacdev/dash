"use strict";

function outcomeTrack() {
  const steps = [
    ["Business outcome", "Describe the job", "compare"],
    ["Success metrics", "Explore reusable graders", "graders"],
    ["Evaluation runs", "Inspect the evidence", "history"],
    ["Refine & rerun", "Revisit an approved prompt", "prompts"],
  ];
  return '<section class="outcome-track" aria-label="DASH evaluation workflow"><ol>' +
    steps.map(([name, hint, route]) =>
      '<li><a href="#' + route + '"><strong>' + esc(name) + '</strong><small>' + esc(hint) + '</small></a></li>'
    ).join("") + '</ol></section>';
}

const tourOpener = document.querySelector<HTMLButtonElement>("#tour-open")!;
const overviewTour = document.querySelector<HTMLDialogElement>("#overview-tour")!;
const tourSeenKey = "dash.overviewTour.seen";
let seenInThisWindow = false;
let tourSceneIndex = 0;

function paintTourScene(index: number) {
  const scene = overviewTourScenes[index];
  if (!scene) return;
  tourSceneIndex = index;
  overviewTour.dataset.scene = String(index);
  overviewTour.dataset.visual = scene.visual;
  overviewTour.querySelector<HTMLElement>("#tour-title")!.textContent = scene.title;
  overviewTour.querySelector<HTMLElement>("#tour-detail")!.textContent = scene.detail;
  const status = overviewTour.querySelector<HTMLElement>("#tour-status")!;
  status.textContent = scene.status ?? "";
  status.hidden = !scene.status;
  const art = overviewTour.querySelector<HTMLElement>(".tour-art")!;
  const next = overviewTour.querySelector<HTMLButtonElement>('[data-tour-action="next"]')!;
  if (art.contains(document.activeElement)) next.focus({preventScroll: true});
  art.innerHTML = scene.illustration;
  const position = (index + 1) + " of " + overviewTourScenes.length;
  overviewTour.querySelector<HTMLElement>(".tour-progress")!.textContent = position;
  overviewTour.querySelector<HTMLElement>("#tour-announcement")!.textContent = overviewTour.open ? [position, scene.title, scene.status].filter(Boolean).join(". ") : "";
  overviewTour.querySelector<HTMLElement>("#tour-error")!.hidden = true;
  const back = overviewTour.querySelector<HTMLButtonElement>('[data-tour-action="back"]')!;
  if (index === 0 && document.activeElement === back) next.focus();
  back.disabled = index === 0;
  next.textContent = index === overviewTourScenes.length - 1 ? "Done" : "Next";
  overviewTour.scrollTop = 0;
  overviewTour.querySelector<HTMLElement>(".tour-body")!.scrollTop = 0;
}

function openOverviewTour() {
  if (tourOpener.hidden || overviewTour.open) return;
  paintTourScene(0);
  overviewTour.showModal();
  seenInThisWindow = true;
  try { localStorage.setItem(tourSeenKey, "1"); } catch { /* This window still remembers the visit. */ }
}

function setOverviewTourAvailable(available: boolean) {
  tourOpener.hidden = !available;
  if (!available) {
    if (overviewTour.open) overviewTour.close();
    return;
  }
  if (seenInThisWindow) return;
  try { seenInThisWindow = localStorage.getItem(tourSeenKey) === "1"; } catch { /* Use the window preference. */ }
  if (!seenInThisWindow) openOverviewTour();
}

tourOpener.addEventListener("click", openOverviewTour);
overviewTour.addEventListener("close", () => {
  if (overviewTour.open) return;
  overviewTour.querySelector<HTMLElement>(".tour-art")!.replaceChildren();
  if (!tourOpener.hidden && trail()[0] === "home") tourOpener.focus({preventScroll: true});
});
overviewTour.addEventListener("click", event => {
  if (!(event.target instanceof Element)) return;
  const action = event.target.closest<HTMLButtonElement>("[data-tour-action]")?.dataset.tourAction;
  if (action === "close" || (action === "next" && tourSceneIndex === overviewTourScenes.length - 1)) {
    overviewTour.close();
  } else if (action === "next" || action === "back") {
    paintTourScene(tourSceneIndex + (action === "next" ? 1 : -1));
  }
});
overviewTour.addEventListener("keydown", event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    paintTourScene(tourSceneIndex + (event.key === "ArrowRight" ? 1 : -1));
  }
});
