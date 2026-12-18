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
 * A move between node selectors is remembered here, on each field it changed, so the field menu
 * can run the reversal. Whether a control undoes with the browser comes from its descriptor.
 */

export type FieldMoveUndo = {
	type: 'move';
	run: () => void;
	/** Every field this move changed. Clearing one clears the rest. */
	fields: Array<{ form: object; fieldId: string }>;
};

const moves = new WeakMap<object, Map<string, FieldMoveUndo>>();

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

/** Remembers one move on every field it changed. The following value update claims it. */
export function registerMoveUndo(fields: FieldMoveUndo['fields'], run: () => void): void {
	const entry: FieldMoveUndo = { type: 'move', run, fields };
	for (const { form, fieldId } of fields) {
		let byField = moves.get(form);
		if (!byField) {
			byField = new Map();
			moves.set(form, byField);
		}
		byField.set(fieldId, entry);
	}
}

export function fieldMoveUndo(form: object, fieldId: string): FieldMoveUndo | undefined {
	return moves.get(form)?.get(fieldId);
}

/** Drops this move from every field it links. */
export function clearFieldUndo(form: object, fieldId: string): void {
	const entry = fieldMoveUndo(form, fieldId);
	if (!entry) return;
	for (const field of entry.fields) {
		const map = moves.get(field.form);
		if (map?.get(field.fieldId) === entry) map.delete(field.fieldId);
	}
}
