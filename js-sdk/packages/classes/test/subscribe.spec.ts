/*
 * Copyright (C) 2007-2026 Crafter Software Corporation. All Rights Reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Lesser General Public License version 3
 * as published by the Free Software Foundation.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public License
 * along with this program. If not, see http://www.gnu.org/licenses/.
 */

import { expect } from 'chai';
import { map } from 'rxjs/operators';
import { Message, MessageScope, MessageTopic } from '@craftercms/models';
import { crafterConf } from '../src/config';
import { Messenger } from '../src/messenger';

class TestMessenger extends Messenger {}

describe('crafterConf.subscribe', () => {
	it('applies operators and emits the current config', () => {
		let site: string | undefined;
		const sub = crafterConf.subscribe(
			(value: string) => (site = value),
			map((config: any) => config.site)
		);
		sub.unsubscribe();
		expect(site).to.equal(crafterConf.getConfig().site);
	});
});

describe('Messenger', () => {
	let originalWindow: typeof globalThis.window;

	beforeEach(() => {
		originalWindow = globalThis.window;
		(globalThis as any).window = new EventTarget();
	});

	afterEach(() => {
		if (originalWindow === undefined) {
			delete (globalThis as any).window;
		} else {
			globalThis.window = originalWindow;
		}
	});

	describe('subscribe', () => {
		it('applies operators and emits published messages', () => {
			const messenger = new TestMessenger();
			let received: string | undefined;
			const sub = messenger.subscribe(
				(value: string) => (received = value),
				map((message: Message) => message.data)
			);
			messenger.publish(MessageTopic.GUEST_CHECK_IN, 'hello', MessageScope.Local);
			sub.unsubscribe();
			expect(received).to.equal('hello');
		});
	});

	describe('subscribeTo', () => {
		it('filters by topic, applies operators, and emits published messages', () => {
			const messenger = new TestMessenger();
			let received: Message | undefined;
			const sub = messenger.subscribeTo(
				MessageTopic.GUEST_CHECK_IN,
				(message: Message) => (received = message),
				MessageScope.Local,
				map((message: Message) => ({ ...message, data: `${message.data}!` }))
			);
			messenger.publish(MessageTopic.GUEST_CHECK_IN, 'hello', MessageScope.Local);
			sub.unsubscribe();
			expect(received?.data).to.equal('hello!');
		});
		it('receives every scope when scope is omitted', () => {
			const messenger = new TestMessenger();
			const received: MessageScope[] = [];
			const sub = messenger.subscribeTo(MessageTopic.GUEST_CHECK_IN, (message: Message) =>
				received.push(message.scope)
			);
			messenger.publish(MessageTopic.GUEST_CHECK_IN, 'a', MessageScope.Local);
			messenger.publish(MessageTopic.GUEST_CHECK_IN, 'b', MessageScope.Broadcast);
			sub.unsubscribe();
			expect(received).to.deep.equal([MessageScope.Local, MessageScope.Broadcast]);
		});
		it('ignores other scopes when scope is passed', () => {
			const messenger = new TestMessenger();
			const received: MessageScope[] = [];
			const sub = messenger.subscribeTo(
				MessageTopic.GUEST_CHECK_IN,
				(message: Message) => received.push(message.scope),
				MessageScope.Local
			);
			messenger.publish(MessageTopic.GUEST_CHECK_IN, 'a', MessageScope.Broadcast);
			messenger.publish(MessageTopic.GUEST_CHECK_IN, 'b', MessageScope.Local);
			sub.unsubscribe();
			expect(received).to.deep.equal([MessageScope.Local]);
		});
	});

});
