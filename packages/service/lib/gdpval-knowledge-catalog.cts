import {readBootstrapData} from "./bootstrap-catalog.cjs";
import {decodeGdpvalKnowledge,type GdpvalKnowledgePin} from "./bootstrap-seeds.cjs";
import {gdpvalRevision,gdpvalTaskPins} from "./gdpval-source.cjs";
export type {GdpvalKnowledgePin} from "./bootstrap-seeds.cjs";

const knowledge=decodeGdpvalKnowledge({revision:gdpvalRevision,tasks:gdpvalTaskPins},readBootstrapData("gdpval-knowledge"));
// Offsets are JavaScript string indices. The excerpt hash covers [task_id, sector, occupation, excerpt].
// The normalized objective fingerprint also excludes a pasted original from its own search.
export const gdpvalKnowledgePins:readonly GdpvalKnowledgePin[]=knowledge.pins;
