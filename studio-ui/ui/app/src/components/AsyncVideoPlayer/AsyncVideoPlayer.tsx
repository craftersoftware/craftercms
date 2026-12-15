/*
 * Copyright (C) 2007-2022 Crafter Software Corporation. All Rights Reserved.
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

import React, { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Button from '@mui/material/Button';
import type { VideoPlayerProps } from '../VideoPlayer/VideoPlayer';
import '../../styles/async-video-player.scss';
import { defineMessages, useIntl } from 'react-intl';
import LoadFailureBoundary from '../ErrorBoundary/LoadFailureBoundary';
import { lazyWithRetry } from '../../utils/lazyWithRetry';

// The video player (VideoPlayer, built on @videojs/react) is large, and it's only needed once the video is known to be
// playable. If its chunk fails to load, the failure is contained here (see LoadFailureBoundary) and requested again
// when the user retries or a player mounts again.
const VideoPlayer = lazyWithRetry(() => import('../VideoPlayer/VideoPlayer'));

interface AsyncVideoPlayerProps {
	playerOptions: VideoPlayerProps;
	nonPlayableMessage?: string;
}

const messages = defineMessages({
	videoBeingProcessed: {
		id: 'asyncVideoPlayer.videoBeingProcessed',
		defaultMessage: 'Video is being processed, preview will be available when processing is complete'
	},
	loading: {
		id: 'words.loading',
		defaultMessage: 'Loading'
	},
	retry: {
		id: 'words.retry',
		defaultMessage: 'Retry'
	},
	videoPlayerLoadFailed: {
		id: 'asyncVideoPlayer.videoPlayerLoadFailed',
		defaultMessage: 'The video player could not be loaded. Check your connection and try again.'
	}
});

function AsyncVideoPlayer(props: AsyncVideoPlayerProps) {
	const { formatMessage } = useIntl();
	const { playerOptions, nonPlayableMessage = formatMessage(messages.videoBeingProcessed) } = props,
		{ src } = playerOptions,
		[result, setResult] = useState<{ src: string; playable: boolean }>(null),
		[playerAttempt, setPlayerAttempt] = useState({ src, n: 0 }),
		// A result only counts for the src it was obtained for, so a new src starts over as "not known yet".
		playable = result?.src === src ? result.playable : null,
		// Same for the retry count: a new src starts at 0 without a setState in the fetch effect.
		attempt = playerAttempt.src === src ? playerAttempt.n : 0,
		errMessageStyle = {
			height: playerOptions.height ? playerOptions.height : 150,
			width: playerOptions.width ? playerOptions.width : 300
		};

	useEffect(() => {
		// async request to check for 404
		// if response is 200 the video is playable
		const controller = new AbortController();
		let cancelled = false;
		fetch(src, { signal: controller.signal })
			.then(function (response) {
				// Only the status is needed; cancel the body so the video itself is not downloaded.
				const cancel = response.body?.cancel();
				if (cancel) void cancel.catch(() => {});
				if (!cancelled) setResult({ src, playable: response.status === 200 });
			})
			.catch(function () {
				if (!cancelled) setResult({ src, playable: false });
			});
		return () => {
			// A slow answer for a previous src must not replace the one for the current src, nor update an unmounted player.
			cancelled = true;
			controller.abort();
		};
	}, [src]);

	const playerSectionRef = useRef<HTMLElement>(null);
	useLayoutEffect(() => {
		// Retry unmounts the button that had focus; move it to the player so it doesn't drop to <body>.
		if (attempt > 0) playerSectionRef.current?.focus();
	}, [attempt]);

	if (playable) {
		return (
			<section className="async-video-player" ref={playerSectionRef} tabIndex={-1}>
				<LoadFailureBoundary
					key={`${src}:${attempt}`}
					fallback={
						<div className="async-video-player--unavailable-message" style={errMessageStyle} role="alert">
							{formatMessage(messages.videoPlayerLoadFailed)}
							<div>
								<Button
									size="small"
									variant="outlined"
									color="inherit"
									onClick={() => setPlayerAttempt({ src, n: attempt + 1 })}
								>
									{formatMessage(messages.retry)}
								</Button>
							</div>
						</div>
					}
				>
					<Suspense
						fallback={
							<div className="async-video-player--loading" style={errMessageStyle} role="status">
								{formatMessage(messages.loading)}
							</div>
						}
					>
						<VideoPlayer {...playerOptions} />
					</Suspense>
				</LoadFailureBoundary>
			</section>
		);
	} else {
		if (playable === null) {
			return (
				<div className="async-video-player--loading" style={errMessageStyle} role="status">
					{formatMessage(messages.loading)}
				</div>
			);
		} else {
			return (
				<div className="async-video-player--unavailable-message" style={errMessageStyle}>
					{nonPlayableMessage}
				</div>
			);
		}
	}
}

export default AsyncVideoPlayer;
