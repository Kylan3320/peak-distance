export const example = new URLSearchParams(location.search).get('example');
const suffix = ['sources', 'error', 'services'].includes(example) ? '-' + example : '';
export const demoStorageKey = 'peak-distance-agent-demo-v1' + suffix;
export const permissionStorageKey = demoStorageKey + '-permissions';
