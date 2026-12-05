import type {ChatTurn} from "./runtime-types.cjs";
import type {VisualFrameDescriptor} from "./visual-evidence.cjs";

// The local bridge advertises these exact versions after its native scene-Q&A smoke test.
export const alpamayoVqa={
  origin:"http://127.0.0.1:8791",
  model:"alpamayo2-edge-mlx-vqa",
  checkpoint:"d28c8413421fbb05d17a2e9d009bc453da5c6de2",
  runtime:"43893667449fd5cdc621a8c8da3624ce014f202f",
  maxOutputTokens:512,
  maxTurnCharacters:16_000,
} as const;
// Ascending native camera IDs: 0, 1, 2, 3, 5 and 6.
const rigCameras=["front-left","front-wide","front-right","rear-left","rear-right","front-telephoto"];

/** The bridge validates each decoded JSON string with Python str.strip() and len(). */
export function alpamayoChatIssue(turns:readonly ChatTurn[]):string|null {
  if(turns.at(-1)?.role!=="user" || !(turns.length===1 || turns.length===2 && turns[0].role==="system"))
    return "Alpamayo accepts a single scene question with optional system instructions. Choose another candidate for a conversation with prior turns.";
  for(const turn of turns){
    const name=turn.role==="system" ? "system instruction" : "scene question including its case input";
    // Python also treats the four ASCII information separators as whitespace.
    if(!/[^\p{White_Space}\u001c-\u001f]/u.test(turn.content))
      return "Enter a nonempty "+name+" for Alpamayo.";
    let count=0;
    for(const _character of turn.content){
      if(++count>alpamayoVqa.maxTurnCharacters)
        return "The "+name+" exceeds Alpamayo’s 16,000-character limit. Shorten this case or choose a different model.";
    }
  }
  return null;
}

export function alpamayoFrameIssue(frames:readonly VisualFrameDescriptor[]|undefined):string|null {
  if(frames?.length===1)return null;
  const geometry="Alpamayo scene Q&A requires one image or four synchronized frames from each of six named cameras.";
  if(frames?.length!==24)return geometry;
  const {width,height}=frames[0];
  if(!width || !height || !frames.every(frame=>frame.width===width && frame.height===height))
    return "All 24 camera frames must have the same verified dimensions. Reattach a matching frame set.";
  const times=new Set<number>();
  for(const frame of frames){
    if(frame.timestampMs===undefined)return geometry;
    times.add(frame.timestampMs);
  }
  if(times.size!==4)return geometry;
  for(const name of rigCameras) {
    const cameraTimes=frames.filter(frame=>frame.camera===name).map(frame=>frame.timestampMs);
    if(cameraTimes.length!==4 || new Set(cameraTimes).size!==4)return geometry;
  }
  const sortedTimes=[...times].sort((a,b)=>a-b);
  if(frames.some((frame,index)=>frame.camera!==rigCameras[Math.floor(index/4)] || frame.timestampMs!==sortedTimes[index%4]))
    return "Order the rig by camera and capture time before starting. Open the attachment, sort the frames and review the new order for both models.";
  return null;
}
