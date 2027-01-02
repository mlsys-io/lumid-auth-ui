// What a field box is called on screen, when that differs from its label.
//
// A label is an identifier: claude-proxy, lumid-identity and every stored
// session use it, and it stays as it was when a box moves. Three boxes moved on
// 2027-01-01 and 01-02, so their labels no longer say where they are. Only live views
// use these names; stored records keep the label they were written with.
const NAMES: Record<string, string> = {
	denmark: 'stockholm',
	'nightly-dk': 'stavanger',
	sjo: 'sydney',
};

export function fieldBoxName(label: string): string {
	return Object.hasOwn(NAMES, label) ? NAMES[label] : label;
}

// "stockholm (label: denmark)", or just the label when the two are the same.
export function fieldBoxNameWithLabel(label: string): string {
	const name = fieldBoxName(label);
	return name === label ? label : `${name} (label: ${label})`;
}

// The label for something a person typed. An unknown label is silently put on
// some other box, so the on-screen name has to work as input too.
export function fieldBoxLabel(typed: string): string {
	const t = typed.trim();
	return Object.keys(NAMES).find((label) => NAMES[label] === t.toLowerCase()) ?? t;
}
