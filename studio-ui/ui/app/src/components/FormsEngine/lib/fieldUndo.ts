/*
 * Copyright (C) 2007-2026 Crafter Software Corporation. All Rights Reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3 as published by
 * the Free Software Foundation.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */

/**
 * A text control or the rich text editor undoes with Ctrl+Z. Every other field keeps its last
 * change in the field itself. A move between node selectors is remembered here, on each field it
 * changed, so the field menu and the snackbar run the same reversal.
 */

const NATIVE_UNDO_TYPES = new Set([
	'auto-filename',
	'file-name',
	'input',
	'input-email',
	'input-link',
	'input-phone',
	'internal-name',
	'numeric-input',
	'rte',
	'textarea'
]);

export function fieldHasNativeUndo(type: string | undefined): boolean {
	return type != null && NATIVE_UNDO_TYPES.has(type);
}

export type FieldMoveUndo = { type: 'move'; run: () => void };

type StoredMove = FieldMoveUndo & { pending: boolean };

const moves = new WeakMap<object, Map<string, StoredMove>>();

type OriginForm = { valueWriteOrigin?: 'controller' | 'rollback' };

/** Tags value writes so the field treats them as a restore, not as a new change to undo. */
export function duringRollback(forms: OriginForm[], run: () => void): void {
	const previous = forms.map((form) => form.valueWriteOrigin);
	for (const form of forms) form.valueWriteOrigin = 'rollback';
	try {
		run();
	} finally {
		forms.forEach((form, index) => {
			form.valueWriteOrigin = previous[index];
		});
	}
}

/** Remembers one move on every field it changed. `pending` is claimed by the value update that follows. */
export function registerMoveUndo(fields: Array<{ form: object; fieldId: string }>, run: () => void): void {
	for (const { form, fieldId } of fields) {
		let byField = moves.get(form);
		if (!byField) {
			byField = new Map();
			moves.set(form, byField);
		}
		byField.set(fieldId, { type: 'move', pending: true, run });
	}
}

/** Returns the move registered for the value update now being applied, once. */
export function claimPendingMove(form: object, fieldId: string): FieldMoveUndo | undefined {
	const entry = moves.get(form)?.get(fieldId);
	if (!entry?.pending) return undefined;
	entry.pending = false;
	return entry;
}

export function clearFieldUndo(form: object, fieldId: string): void {
	moves.get(form)?.delete(fieldId);
}
