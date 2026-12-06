"use strict";

interface OverviewTourScene {
  readonly title: string;
  readonly status?: string;
  readonly detail: string;
  readonly visual: string;
  readonly illustration: string;
}

// Only shipped, static artwork is passed to this template. Each diagram describes
// the relationship in words as well as drawing it, including with motion disabled.
function tourDiagram(label: string, drawing: string): string {
  return '<svg class="tour-diagram" viewBox="0 0 360 142" role="img" aria-label="' + label +
    '" xmlns="http://www.w3.org/2000/svg"><g class="tour-lines">' + drawing + '</g></svg>';
}

const overviewTourScenes: readonly OverviewTourScene[] = [
  {
    visual: "domains",
    title: "Start with a decision from your industry",
    detail: "Verify reported earnings in Financial Services, inspect a bearing in Manufacturing, or check an automotive door panel for dents. Follow the bearing through one evaluation.",
    illustration: tourDiagram("A financial statement, a bearing drawing and an automotive door panel show three sources of evaluation evidence.", `
      <g transform="translate(11 16) scale(.91)">
        <path class="tour-sheet" d="M5 9h76l15 15v79H5z"/><path d="M81 9v15h15"/>
        <path d="M18 30h38m-38 8h23"/><path class="tour-faint" d="M17 82h66M17 65h66M17 49h66"/>
        <path class="tour-accent tour-draw" pathLength="1" d="M20 78l17-13 14 3 23-24"/>
        <circle class="tour-pin" cx="74" cy="44" r="3"/>
      </g>
      <path class="tour-faint" d="M118 30v84m114-84v84"/>
      <g transform="translate(175 70) scale(.89)">
        <circle class="tour-sheet" r="49"/><circle r="39"/><circle r="22"/><circle class="tour-cut" r="15"/>
        <g class="tour-accent tour-bearing">
          <circle cy="-31" r="5"/><circle cx="22" cy="-22" r="5"/><circle cx="31" r="5"/><circle cx="22" cy="22" r="5"/>
          <circle cy="31" r="5"/><circle cx="-22" cy="22" r="5"/><circle cx="-31" r="5"/><circle cx="-22" cy="-22" r="5"/>
        </g>
      </g>
      <g transform="translate(241 25)">
        <path class="tour-sheet" d="M4 40 25 12q4-6 12-6h52q6 0 6 7v67q0 6-7 8l-67 8Q8 98 7 85z"/>
        <path class="tour-cut" d="m16 38 15-21q2-3 7-3h47v24z"/>
        <path d="M5 45h89m-20 7h10m-66 32 60-7"/>
        <path class="tour-accent tour-draw tour-later" pathLength="1" d="M36 66q6-7 13-3l5-3"/>
      </g>
    `),
  },
  {
    visual: "objective",
    title: "Define what a good inspection catches",
    detail: "The drawing allows 18–22 mm. A 24 mm bearing should be held. Review suggested measures for defects caught and good parts flagged by mistake.",
    illustration: tourDiagram("The measured diameter of 24 millimetres falls above the permitted interval from 18 to 22 millimetres.", `
      <path class="tour-faint" d="M34 79h291"/>
      <rect class="tour-band" x="66" y="69" width="140" height="21" rx="3"/>
      <path d="M66 62v33m35-21v10m35-14v18m35-14v10m35-22v33m35-21v10m35-14v18"/>
      <g class="tour-type"><text x="66" y="117">18</text><text x="206" y="117">22</text></g>
      <g class="tour-gauge">
        <rect class="tour-note" x="242" y="21" width="68" height="30" rx="6"/>
        <text class="tour-type" x="276" y="42">24 mm</text>
        <path class="tour-accent" d="M276 52v13"/><path class="tour-pin" d="m272 63 4 6 4-6z"/>
      </g>
    `),
  },
  {
    visual: "compare",
    title: "Ask two models the same question",
    detail: "Give both models the same inspection record and prompt. One says HOLD and the other says RELEASE. Now you can compare their decisions against a common rule.",
    illustration: tourDiagram("One bearing record branches to model A, which answers HOLD, and model B, which answers RELEASE.", `
      <path class="tour-sheet" d="M24 45h45l12 12v43H24z"/><path d="M69 45v12h12m-44 9h24m-24 10h31m-31 10h21"/>
      <path class="tour-faint" d="M82 72h31q8 0 8-9V44q0-8 9-8h34m-81 36h30q8 0 8 9v18q0 8 9 8h34"/>
      <path class="tour-accent tour-draw" pathLength="1" d="M82 72h31q8 0 8-9V44q0-8 9-8h34"/>
      <path class="tour-accent tour-draw tour-later" pathLength="1" d="M82 72h31q8 0 8 9v18q0 8 9 8h34"/>
      <g class="tour-type">
        <circle class="tour-sheet" cx="181" cy="36" r="17"/><text x="181" y="42">A</text>
        <circle class="tour-sheet" cx="181" cy="107" r="17"/><text x="181" y="113">B</text>
        <path d="M199 36h20m-20 71h20"/>
        <rect class="tour-note" x="220" y="20" width="108" height="32" rx="6"/><text x="274" y="42">HOLD</text>
        <rect class="tour-sheet" x="220" y="91" width="108" height="32" rx="6"/><text x="274" y="113">RELEASE</text>
      </g>
    `),
  },
  {
    visual: "agents",
    title: "Compare deployed agents in Agent EvalBench",
    detail: "Give Pi and Hermes the same commissioning packet, or compare two releases from your own compatible agent endpoint. Did each request the missing signed checklist? Inspect each answer alongside the tool calls its host reported.",
    illustration: tourDiagram("The same packet, RC-17, goes to Pi and Hermes. Each lane shows where to inspect reported tool calls and the final answer.", `
      <path class="tour-faint" d="M61 76h11V48h27M72 76v28h27"/>
      <path class="tour-accent tour-draw" pathLength="1" d="M61 76h11V48h27m-5-4 5 4-5 4"/>
      <path class="tour-accent tour-draw tour-later" pathLength="1" d="M72 76v28h27m-5-4 5 4-5 4"/>
      <g class="tour-type"><text x="32" y="81">RC-17</text><text x="141" y="53">Pi</text><text x="141" y="109">Hermes</text>
        <text x="222" y="18">Tool calls</text><text x="314" y="18">Answer</text></g>
      <path class="tour-faint" d="M181 48h143m-143 56h143"/>
      <g transform="translate(222 48)"><circle class="tour-sheet" r="15"/><path d="m-4-5-5 5 5 5m8-10 5 5-5 5"/></g>
      <g transform="translate(222 104)"><circle class="tour-sheet" r="15"/><path d="m-4-5-5 5 5 5m8-10 5 5-5 5"/></g>
      <g transform="translate(314 48)"><rect class="tour-sheet" x="-16" y="-13" width="32" height="26" rx="4"/><path d="M-8-3H8M-8 4h11"/></g>
      <g transform="translate(314 104)"><rect class="tour-sheet" x="-16" y="-13" width="32" height="26" rx="4"/><path d="M-8-3H8M-8 4h11"/></g>
    `),
  },
  {
    visual: "graders",
    title: "Score the decision against the evidence",
    detail: "Choose an industry grader or review a rule drafted from your criteria. Here the verified answer is HOLD. A rule that checks the decision gives HOLD one point and RELEASE zero.",
    illustration: tourDiagram("A decision rubric scores the HOLD answer one out of one and the RELEASE answer zero out of one.", `
      <rect class="tour-sheet" x="38" y="18" width="284" height="106" rx="9"/>
      <path class="tour-faint" d="M39 70h282m-80-51v104"/>
      <g class="tour-type"><text class="tour-left" x="63" y="50">HOLD</text><text class="tour-left" x="63" y="102">RELEASE</text>
        <text x="282" y="50">1 / 1</text><text x="282" y="102">0 / 1</text>
      </g>
      <circle class="tour-band" cx="204" cy="45" r="13"/><path class="tour-accent tour-draw" pathLength="1" d="m198 45 4 4 8-9"/>
      <circle class="tour-cut" cx="204" cy="96" r="13"/><path class="tour-error tour-draw tour-later" pathLength="1" d="m199 91 10 10m0-10-10 10"/>
    `),
  },
  {
    visual: "trace",
    title: "Follow a result back to its source",
    detail: "For an agent run, inspect the tool lookup, final decision and grader receipt. Sync the trace to Opik when configured. Review an Expert Log finding and retest the same case after a change.",
    illustration: tourDiagram("An agent looks up the drawing and returns its decision. The grader checks that answer. A follow-up repeats the case to test a change.", `
      <path class="tour-faint" d="M53 58h253"/>
      <path class="tour-accent tour-draw" pathLength="1" d="M53 58h253"/>
      <g transform="translate(56 58)"><circle class="tour-sheet" r="22"/><path d="M-11-1h5l3-7 5 15 4-8h5"/></g>
      <g transform="translate(180 58)"><circle class="tour-note" r="22"/><path d="M-9-8H9v12H0l-6 5V4h-3z"/></g>
      <g transform="translate(304 58)"><circle class="tour-sheet" r="22"/><path d="m-9 1 6 6L9-6"/></g>
      <g class="tour-type"><text x="56" y="103">Lookup</text><text x="180" y="103">Answer</text><text x="304" y="103">Grade</text></g>
      <path class="tour-faint tour-dash" d="M304 111v5a7 7 0 0 1-7 7H64a7 7 0 0 1-7-7v-5m-4 4 4-5 4 5"/>
    `),
  },
  {
    visual: "hosting",
    title: "Choose where inference runs",
    detail: "Run a local model on your device, connect to a private deployment on your network, or select a closed model through its API. The selected endpoint receives the case.",
    illustration: tourDiagram("A case can run on a local device, a private server or a model API. The example route sends the case to the private server.", `
      <path class="tour-faint tour-dash" d="M145 16H57v13m159-13h87v13"/>
      <text class="tour-type" x="158" y="20">Case</text>
      <path class="tour-accent tour-draw" pathLength="1" d="M182 15h11v15m-4-4 4 5 4-5"/>
      <g transform="translate(21 33)">
        <rect class="tour-sheet" x="4" y="6" width="61" height="40" rx="4"/><path class="tour-cut" d="m4 46-8 8h77l-8-8z"/>
        <path class="tour-accent" d="m17 22 6 5-6 5m14 0h13"/>
      </g>
      <g transform="translate(144 32)"><rect class="tour-note" x="5" y="3" width="61" height="58" rx="5"/>
        <path d="M7 22h57M7 41h57m-24-28h15m-15 19h15m-15 19h15"/>
        <g class="tour-node"><circle class="tour-pin" cx="17" cy="13" r="2"/><circle class="tour-pin" cx="17" cy="32" r="2"/><circle class="tour-pin" cx="17" cy="51" r="2"/></g>
      </g>
      <g transform="translate(270 38)"><path class="tour-sheet" d="M10 42a15 15 0 0 1 1-30 22 22 0 0 1 41-1 16 16 0 0 1 2 31z"/>
        <path class="tour-accent" d="m24 19-7 7 7 6m14-13 7 7-7 6m-8 2 4-17"/></g>
      <g class="tour-type"><text x="56" y="119">Local</text><text x="180" y="119">Private</text><text x="303" y="119">API</text></g>
    `),
  },
  {
    visual: "hil",
    title: "HIL",
    status: "Planned Feature",
    detail: "With Hardware in the Loop, you could set a target speed in DASH and run a physical controller against a simulated motor. DASH would show whether the speed reached the target within tolerance.",
    illustration: tourDiagram("DASH sets a target. A physical controller commands a simulated motor, which sends speed feedback to the controller. DASH compares that speed with the target.", `
      <rect class="tour-sheet" x="106" y="4" width="148" height="30" rx="6"/>
      <text class="tour-type" x="180" y="25">DASH test</text>
      <path class="tour-faint" d="M106 20H56v24m-4-5 4 5 4-5M296 45V20h-42m5-4-5 4 5 4"/>
      <rect class="tour-sheet" x="30" y="51" width="52" height="52" rx="7"/>
      <path d="M24 61h6m-6 11h6m-6 11h6m-6 11h6m52-33h6m-6 11h6m-6 11h6m-6 11h6"/>
      <path class="tour-accent" d="M36 80h9V67h10v19h10V73h10"/>
      <circle class="tour-sheet" cx="296" cy="77" r="26"/><circle cx="296" cy="77" r="5"/>
      <g class="tour-motor"><path d="M296 72q-10-13-4-16 8-2 10 9m-2 14q15-2 14 6-2 7-12 4m-9-7q-5 14-11 10-5-5 3-12"/></g>
      <path class="tour-accent tour-draw" pathLength="1" d="M96 72h163m-6-5 6 5-6 5"/>
      <path class="tour-accent tour-draw tour-later" pathLength="1" d="M259 87H96m6-5-6 5 6 5"/>
      <g class="tour-type"><text x="179" y="63">Command</text><text x="179" y="111">Speed feedback</text>
        <text x="56" y="135">Controller</text><text x="294" y="135">Simulated motor</text></g>
    `),
  },
  {
    visual: "resources",
    title: "Get started with DASH",
    detail: "Try a recorded case in the operator guide, or return to Overview to choose your first evaluation.",
    illustration: `<div class="tour-resources">
      <img class="tour-github-mark" src="assets/github-mark.svg" width="44" height="44" alt="">
      <p class="tour-credit">Created by <strong>Nik Sachdeva</strong><span>Apache License 2.0</span></p>
      <div class="tour-links">
        <a href="https://github.com/niksacdev/dash" target="_blank" rel="noopener noreferrer" data-tour-link="repository">DASH on GitHub</a>
        <a href="https://niksacdev.github.io/dash/first-run.html" target="_blank" rel="noopener noreferrer" data-tour-link="guide">Getting started guide</a>
      </div>
    </div>`,
  },
];
