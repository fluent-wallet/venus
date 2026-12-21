const { execFileSync } = require('node:child_process');
const { appendFileSync } = require('node:fs');
const { version } = require('../../package.json');

function nextQaVersion() {
  const prefix = `v${version}-qa.`;
  const tags = execFileSync('git', ['tag', '--list', `${prefix}*`], { encoding: 'utf8' });
  let latest = 0;
  for (const tag of tags.trim().split('\n')) {
    const number = Number(tag.slice(prefix.length));
    if (Number.isInteger(number)) latest = Math.max(latest, number);
  }
  return `${version}-qa.${latest + 1}`;
}

const displayVersion = process.env.GITHUB_REF_NAME === 'qa' ? nextQaVersion() : version;
const buildNumber = execFileSync('git', ['rev-list', '--count', 'HEAD'], { encoding: 'utf8' }).trim();

appendFileSync(process.env.GITHUB_OUTPUT, `displayVersion=${displayVersion}\nbuildNumber=${buildNumber}\ntag=v${displayVersion}\n`);
appendFileSync(process.env.GITHUB_STEP_SUMMARY, `| Version | Build number |\n| --- | --- |\n| ${displayVersion} | ${buildNumber} |\n`);
