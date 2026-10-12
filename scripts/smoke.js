const {
  listAllProfiles,
  resolveProfile,
  loadSettings,
  isChromeProcessRunning,
  cloneExists,
} = require('../lib/chromeProfiles');

const profiles = listAllProfiles();
console.log('Profiles:');
for (const p of profiles) {
  console.log(` - ${p.id} :: ${p.label}`);
}
const settings = loadSettings();
const selected = resolveProfile(settings.profileId);
console.log('Selected:', selected.label);
console.log('Chrome running:', isChromeProcessRunning());
console.log('Clone exists:', selected.directory ? cloneExists(selected.directory) : false);
console.log('ok');
