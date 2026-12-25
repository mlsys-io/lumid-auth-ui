// What a person with no chats yet sees under the home composer: the guided tutorial and three first questions.
// The home page showed everyone suggestion chips until 2026-08-03 (removed as noise); someone who has chatted before
// still sees none. A question only fills the composer: the person presses send.

import { Link } from 'react-router-dom';
import { useRecentChats } from '@/components/useRecentChats';

const FIRST_QUESTIONS = [
	'What can I do with Lumid? Give me three examples.',
	'Which apps in the marketplace would suit my work? Ask me what I do first.',
	'What did my apps run today, and did anything fail?',
];

export function HomeStarters({ onPick }: { onPick: (q: string) => void }) {
	const { items, loaded, failed } = useRecentChats(1);
	// A list that couldn't be read is not an empty one.
	if (!loaded || failed || items.length > 0) return null;
	return (
		<div className="mx-auto mt-2 w-full max-w-[640px] px-4 text-center" data-home-starters>
			<p className="text-meta text-ink-700">
				New here? <Link to="/onboard" className="font-medium text-gold-700 underline-offset-4 hover:underline">Take the guided tutorial</Link>, or start with a question:
			</p>
			<div className="mt-2 flex flex-col items-stretch gap-1.5 sm:items-center">
				{FIRST_QUESTIONS.map((q) => (
					<button key={q} type="button" onClick={() => onPick(q)}
						className="rounded-lg border border-ink-200 bg-card px-3 py-1.5 text-left text-meta text-ink-700 transition-colors hover:border-ink-300 hover:text-ink-900 sm:text-center">
						{q}
					</button>
				))}
			</div>
		</div>
	);
}
