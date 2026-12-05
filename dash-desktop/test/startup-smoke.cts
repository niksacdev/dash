import assert from "node:assert/strict";
import {cpSync,mkdirSync,mkdtempSync,symlinkSync,writeFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {tmpdir} from "node:os";
import {app,dialog} from "electron";
import {mock} from "node:test";

// Exercise the production startup/dialog boundary in fresh Electron processes.
const missing=process.argv.includes("--missing-catalog");
const damaged=process.argv.includes("--damaged-catalog");
const profile=mkdtempSync(join(tmpdir(),"dash-startup-smoke-"));
app.setPath("userData",profile);
app.dock?.hide();
const dist=join(__dirname,"..");
let entry=join(dist,"main.cjs");
if (missing || damaged) {
  // Damage only this private copy of the installation. Other processes can use the built app.
  const install=join(profile,"install");
  mkdirSync(join(install,"bootstrap"),{recursive:true});
  for (const name of ["main.cjs","desktop.cjs","agents","lib","ui/assets/dash-icon.png"])
    cpSync(join(dist,name),join(install,name),{recursive:true});
  symlinkSync(join(dist,"../node_modules"),join(install,"node_modules"),"junction");
  if (damaged) writeFileSync(join(install,"bootstrap/dash-bootstrap.sqlite"),"synthetic-private-marker");
  entry=join(install,"main.cjs");
} else writeFileSync(join(profile,"dash.sqlite"),"synthetic-private-marker");
const dialogs=mock.method(dialog,"showErrorBox",()=>{});
const deadline=setTimeout(()=>{console.error("DASH did not handle its failed startup.");app.exit(1);},15000);
app.once("before-quit",event=>{
  event.preventDefault();
  clearTimeout(deadline);
  try {
    assert.equal(dialogs.mock.callCount(),1);
    const [title,message]=dialogs.mock.calls[0].arguments;
    assert.equal(title,"DASH could not open the workbench");
    assert.ok(typeof message==="string");
    if (missing || damaged) {
      assert.match(message,/npm --prefix dash-desktop run bootstrap/);
      assert.match(message,/restart DASH/);
    } else assert.match(message,/workspace database/);
    assert.doesNotMatch(message,/synthetic-private-marker|SQLITE_|dash-startup-smoke-/);
    console.log("Startup smoke passed for the "+(missing ? "missing catalog" : damaged ? "damaged catalog" : "damaged workspace")+".");
    app.exit(0);
  } catch(error) { console.error(error);app.exit(1); }
});
app.once("quit",()=>{try {rmSync(profile,{recursive:true,force:true});} catch { /* The OS can still own the profile on exit. */ }});
void import(pathToFileURL(entry).href).catch(error=>{console.error(error);app.exit(1);});
