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

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Card from '@mui/material/Card';
import CardHeader, { cardHeaderClasses } from '@mui/material/CardHeader';
import IconButton from '@mui/material/IconButton';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import { Site } from '../../models/Site';
import CardMedia from '@mui/material/CardMedia';
import CardActions from '@mui/material/CardActions';
import Tooltip from '@mui/material/Tooltip';
import { FormattedMessage, useIntl } from 'react-intl';
import CardActionArea from '@mui/material/CardActionArea';
import Box from '@mui/material/Box';
import { alpha, Typography } from '@mui/material';
import { visuallyHidden } from '@mui/utils';
import { PublishingStatus } from '../../models/Publishing';
import { PublishingStatusButtonUI } from '../PublishingStatusButton';
import SiteStatusIndicator from '../SiteStatusIndicator/SiteStatusIndicator';
import { toColor } from '../../utils/string';
import useProjectPreviewImage from '../../hooks/useProjectPreviewImage';
import { PROJECT_PREVIEW_IMAGE_UPDATED } from '../../utils/constants';
import { of, Subscription } from 'rxjs';
import { fetchStatus } from '../../services/publishing';
import { catchError, delay, switchMap } from 'rxjs/operators';
import cardTitleStyles, { cardSubtitleStyles } from '../../styles/card';
import ItemPublishingTargetIcon from '../ItemPublishingTargetIcon';
import { ItemStateMap } from '../../models';

// Line-clamp clips extra lines, so a wrapped subtitle overflows vertically (scrollHeight).
// scrollWidth covers a single line that overflows sideways.
const isClipped = (el: HTMLElement | null) =>
	Boolean(el && (el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight));

interface SiteCardProps {
	site: Site;
	onSiteClick(site: Site): void;
	onDeleteSiteClick(site: Site): void;
	onEditSiteClick(site: Site): void;
	onDuplicateSiteClick(siteId: string): void;
	onConfigurationClick?(site: Site): void;
	onPublishButtonClick(
		event: React.MouseEvent<HTMLButtonElement, MouseEvent>,
		site: Site,
		status: PublishingStatus
	): void;
	fallbackImageSrc?: string;
	compact?: boolean;
	disabled?: boolean;
}

export function SiteCard(props: SiteCardProps) {
	const {
		site,
		onSiteClick,
		onDeleteSiteClick,
		onEditSiteClick,
		onDuplicateSiteClick,
		onConfigurationClick,
		fallbackImageSrc,
		compact = false,
		disabled,
		onPublishButtonClick
	} = props;
	const [publishingStatus, setPublishingStatus] = useState<PublishingStatus>();
	const [isFetching, setIsFetching] = useState<boolean>(false);
	const [actionsMenuAnchorEl, setActionsMenuAnchorEl] = useState<null | HTMLElement>(null);
	const descriptionRef = useRef<HTMLHeadingElement>(null);
	const [descriptionTooltipOpen, setDescriptionTooltipOpen] = useState(false);
	const isSiteReady = site.state === 'READY';
	const [dataUrl, fetch] = useProjectPreviewImage(site.id, fallbackImageSrc);
	const color = useMemo(() => toColor(site.name), [site.name]);
	const { formatMessage } = useIntl();
	const stagingEnabledLabel = formatMessage({ defaultMessage: 'Staging is enabled for this project' });
	const hasActionsMenu =
		isSiteReady &&
		(Boolean(onDuplicateSiteClick) ||
			Boolean(onDeleteSiteClick) ||
			Boolean(onConfigurationClick) ||
			(compact && Boolean(onEditSiteClick)));

	const handleActionsMenuClose = () => setActionsMenuAnchorEl(null);

	useEffect(() => {
		if (isSiteReady) {
			setIsFetching(true);
			const subscription = fetchStatus(site.id)
				.pipe(
					// The back seems to 400 to checking publishing status right after creating a very large site.
					// This attempts to retry the request once after a delay.
					catchError((e, c) =>
						of(null).pipe(
							delay(1000),
							switchMap(() => fetchStatus(site.id))
						)
					)
				)
				.subscribe({
					next: (status) => {
						setPublishingStatus(status);
						setIsFetching(false);
					},
					error: (error) => {
						console.log(error);
						setIsFetching(false);
					}
				});
			return () => {
				subscription?.unsubscribe();
				setIsFetching(false);
			};
		}
	}, [site.id, isSiteReady]);

	useEffect(() => {
		let subscription: Subscription | undefined;
		const callback = () => {
			subscription = fetch();
		};
		document.addEventListener(PROJECT_PREVIEW_IMAGE_UPDATED, callback);
		return () => {
			subscription?.unsubscribe();
			document.removeEventListener(PROJECT_PREVIEW_IMAGE_UPDATED, callback);
		};
	}, [fetch]);

	return (
		<Card
			sx={{
				// Fill the grid cell, and stay 340px where the row is wider than that. A fixed 340px card
				// plus the sidebar is wider than the 320px reflow viewport.
				width: '100%',
				maxWidth: 340,
				minWidth: 0,
				position: 'relative',
				display: compact ? 'flex' : 'block'
			}}
		>
			<CardActionArea
				onClick={() => onSiteClick(site)}
				component="div"
				disabled={disabled || !isSiteReady}
				sx={{ minWidth: 0 }}
			>
				<CardHeader
					title={
						<Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0 }}>
							<Box component="span" className="cardTitle">
								{site.name}
							</Box>
							{site.stagingEnabled && (
								<Tooltip title={stagingEnabledLabel}>
									<Box component="span" sx={{ display: 'inline-flex', flexShrink: 0, ml: 0.5 }}>
										<ItemPublishingTargetIcon
											item={{ stateMap: { staged: true } as ItemStateMap }}
											displayTooltip={false}
											fontSize="small"
										/>
										<Box component="span" sx={visuallyHidden}>
											{stagingEnabledLabel}
										</Box>
									</Box>
								</Tooltip>
							)}
						</Box>
					}
					sx={{
						height: '77px',
						width: '100%',
						boxSizing: 'border-box',
						'& .cardTitle': {
							...cardTitleStyles
						},
						'& .cardSubtitle': {
							...cardSubtitleStyles,
							WebkitLineClamp: 1
						},
						[`.${cardHeaderClasses.action}`]: {
							alignSelf: 'center'
						},
						...(!isSiteReady && {
							paddingRight: '55px'
						})
					}}
					subheader={
						site.description && (
							<Tooltip
								describeChild
								title={site.description}
								open={descriptionTooltipOpen}
								onOpen={() => {
									// The heading already holds the full description. Open only when that text is clipped.
									if (isClipped(descriptionRef.current)) setDescriptionTooltipOpen(true);
								}}
								onClose={() => setDescriptionTooltipOpen(false)}
							>
								{/* describeChild would set title while closed, and that repeats the heading. */}
								<Typography
									ref={descriptionRef}
									title={undefined}
									color="textSecondary"
									component="h2"
									variant="subtitle2"
									className="cardSubtitle"
								>
									{site.description}
								</Typography>
							</Tooltip>
						)
					}
					onClick={(e) => {
						e.stopPropagation();
						onSiteClick(site);
					}}
					slotProps={{
						title: {
							variant: 'subtitle2',
							component: 'h2'
						}
					}}
				/>
				{!compact && (
					<CardMedia
						component={dataUrl ? 'img' : 'div'}
						image={dataUrl}
						title={site.name}
						sx={(theme) => ({
							height: '226px',
							display: 'flex',
							alignItems: 'center',
							placeContent: 'center',
							backgroundColor: theme.palette.mode === 'light' ? color : alpha(color, 0.6)
						})}
						children={
							dataUrl ? undefined : (
								<Typography
									variant="h6"
									component="span"
									sx={(theme) => ({ color: theme.palette.getContrastText(color) })}
								>
									{site.name}
								</Typography>
							)
						}
					/>
				)}
			</CardActionArea>
			<CardActions
				sx={[{ placeContent: 'center space-between' }, compact ? { flexShrink: 0 } : { minHeight: '64px' }]}
				disableSpacing
			>
				{isSiteReady && (
					<PublishingStatusButtonUI
						isFetching={isFetching}
						enabled={publishingStatus?.enabled}
						published={publishingStatus?.published}
						currentTask={publishingStatus?.currentTask}
						variant="icon"
						size={compact ? 'small' : 'medium'}
						onClick={(e) => onPublishButtonClick(e, site, publishingStatus)}
						disabled={disabled || isFetching}
					/>
				)}
				{!compact && isSiteReady && onEditSiteClick && (
					<Tooltip title={formatMessage({ id: 'words.edit', defaultMessage: 'Edit' })}>
						<IconButton
							onClick={() => onEditSiteClick(site)}
							size="medium"
							disabled={disabled}
							aria-label={formatMessage({ id: 'words.edit', defaultMessage: 'Edit' })}
						>
							<EditRoundedIcon />
						</IconButton>
					</Tooltip>
				)}
				{hasActionsMenu && (
					<>
						<IconButton
							onClick={(e) => setActionsMenuAnchorEl(e.currentTarget)}
							size={compact ? 'small' : 'medium'}
							disabled={disabled}
							aria-label={formatMessage({ defaultMessage: 'Options' })}
						>
							<MoreVertIcon />
						</IconButton>
						<Menu anchorEl={actionsMenuAnchorEl} open={Boolean(actionsMenuAnchorEl)} onClose={handleActionsMenuClose}>
							{compact && onEditSiteClick && (
								<MenuItem
									onClick={() => {
										handleActionsMenuClose();
										onEditSiteClick(site);
									}}
								>
									<FormattedMessage id="words.edit" defaultMessage="Edit" />
								</MenuItem>
							)}
							{onDuplicateSiteClick && (
								<MenuItem
									onClick={() => {
										handleActionsMenuClose();
										onDuplicateSiteClick(site.id);
									}}
								>
									<FormattedMessage defaultMessage="Duplicate" />
								</MenuItem>
							)}
							{onConfigurationClick && (
								<MenuItem
									onClick={() => {
										handleActionsMenuClose();
										onConfigurationClick(site);
									}}
								>
									<FormattedMessage defaultMessage="Configuration" />
								</MenuItem>
							)}
							{onDeleteSiteClick && (
								<MenuItem
									onClick={() => {
										handleActionsMenuClose();
										onDeleteSiteClick(site);
									}}
								>
									<FormattedMessage defaultMessage="Delete" />
								</MenuItem>
							)}
						</Menu>
					</>
				)}
			</CardActions>
			{!isSiteReady && (
				<SiteStatusIndicator state={site.state} sx={{ position: 'absolute', top: '22px', right: '20px' }} />
			)}
		</Card>
	);
}

export default SiteCard;
