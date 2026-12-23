// Puts the newest build where FollowMe is installed. Windows lets a running app be renamed, so it can stay open.
import { copyFileSync, existsSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const built = fileURLToPath(new URL("../src-tauri/target/release/followme.exe", import.meta.url));
const app = join(process.env.LOCALAPPDATA, "FollowMe", "followme.exe");
const previous = join(process.env.LOCALAPPDATA, "FollowMe", "followme-previous.exe");

function stop(message) {
  console.error(message);
  process.exit(1);
}

if (!existsSync(built)) stop("There is no build yet. Run: npm run update");
if (!existsSync(app)) stop(`FollowMe isn't installed in ${app}.`);
try {
  rmSync(previous, { force: true });
} catch {
  stop("FollowMe still runs the version before the last update. Close it, then try again.");
}
renameSync(app, previous);
try {
  copyFileSync(built, app);
} catch (error) {
  rmSync(app, { force: true });
  renameSync(previous, app);
  stop(`Nothing was changed. ${error.message}`);
}
console.log("FollowMe is updated. If it's open, close it and open it again.");
