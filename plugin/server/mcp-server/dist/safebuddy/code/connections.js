// packages/mcp-server/dist/safebuddy/code/connections.js
import { projectFinding } from "../checks/check.js";
import { PRACTICE, readText } from "./keys.js";
var READ = /\.(?:[cm]?[jt]sx?|py|java|kt|go|rb|php|cs|ya?ml|toml|ini|cfg|conf|properties|json|env)$|(?:^|\/)\.env[^/]*$/i, HERE = /^(?:localhost|127\.0\.0\.1|\[::1\])$/i, ADDRESS = /\b(?:postgres(?:ql)?|mysql|mariadb|mssql|sqlserver)(?:\+\w+)?:\/\/(postgres|root|sa|admin)(?::[^@\s"'`]*)?@([^\s"'`/:]+)/i, USER = /\b(?:db_?|database_?|pg_?|mysql_?)?user(?:name)?["']?\s*[:=]\s*["'](postgres|root|sa)["']/i, UNCHECKED = /\brejectUnauthorized["']?\s*:\s*false\b|\bNODE_TLS_REJECT_UNAUTHORIZED\b["'\]]*\s*[:=]\s*["']?0\b|\bverify\s*=\s*False\b|\bCERT_NONE\b/, OPEN = /\bsslmode["']?\s*[:=]\s*["']?(?:disable|allow)\b/i;
function connectionFindings(dir, files) {
  let out = [];
  for (let file of files.filter((f) => READ.test(f) && !PRACTICE.test(f) && !/(?:^|\/)(?:package(?:-lock)?|tsconfig[^/]*)\.json$/.test(f))) {
    let lines = readText(dir, file)?.split(/\r?\n/) ?? [], add = (check, asvs, line, reason) => {
      out.some((f) => f.check === check && f.file === file) || out.push(projectFinding({ check, asvs, place: `${file}, connection`, cause: `${check}:${file}`, result: "POSSIBLE", severity: "medium", file, line: line + 1, reason }));
    };
    lines.forEach((l, i) => {
      if (l.length > 2e3 || /^\s*(?:#|\/\/|\/?\*)/.test(l))
        return;
      let [, name, host] = ADDRESS.exec(l) ?? [], user = name ?? USER.exec(l)?.[1];
      user && !(host && HERE.test(host)) && add("database-rights", "13.2.2", i, `line ${i + 1} connects to the database as "${user}", which is usually its administrator. The app needs a user of its own that may only read and write its tables`), UNCHECKED.test(l) ? add("connection-settings", "12.3.2", i, `line ${i + 1} turns off the check of who answers, so somebody in between could read and change what is sent`) : OPEN.test(l) && !/localhost|127\.0\.0\.1/.test(l) && add("connection-settings", "12.3.1", i, `line ${i + 1} connects to the database without encryption`);
    });
  }
  return out;
}
export {
  connectionFindings
};
