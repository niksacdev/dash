import {gdpvalKnowledgePins} from "../lib/gdpval-knowledge-catalog.cjs";
import {loadGdpvalExcerpt} from "../lib/gdpval-knowledge-search.cjs";
import {gdpvalBootstrapDirectory,gdpvalTaskPins,loadGdpvalTask} from "../lib/gdpval-source.cjs";

async function main(args:readonly string[]):Promise<void>{
  if(args.length && (args.length!==1 || args[0]!=="--offline"))
    throw Error("Usage: npm run bootstrap:gdpval [-- --offline]");
  const options={offline:args[0]==="--offline"};
  for(const task of gdpvalTaskPins){
    await loadGdpvalTask(task.taskId,gdpvalBootstrapDirectory,options);
    console.log("Verified task · "+task.title);
  }
  for(const pin of gdpvalKnowledgePins){
    await loadGdpvalExcerpt(pin,gdpvalBootstrapDirectory,options);
    console.log("Verified context · "+pin.title);
  }
  console.log("Verified "+gdpvalTaskPins.length+" published tasks and "+gdpvalKnowledgePins.length+" context excerpts in "+gdpvalBootstrapDirectory);
}

main(process.argv.slice(2)).catch((error:unknown)=>{
  console.error(error instanceof Error?error.message:"GDPval cache preparation failed.");
  process.exitCode=1;
});
