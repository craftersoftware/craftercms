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

package org.craftercms.studio.api.v2.repository;

import org.craftercms.studio.api.v2.dal.publish.PublishItem;

import java.util.Collection;
import java.util.List;

/**
 * Represents a publish item to be processed
 */
public interface PublishItemTO {
	String getPath();

	PublishItem.Action getAction();

	int getError();

	void setFailed(int error);

	void setCompleted();

	/**
	 * For the deletion of the previous path of a moved item, returns the item that copies the new path.
	 * The previous path should be deleted only if that copy succeeds.
	 *
	 * @return the copy item, or {@code null} if this item does not depend on a copy
	 */
	default PublishItemTO getCopyDependency() {
		return null;
	}

	/**
	 * For the deletion of a previous path claimed by one or more moved items, returns the items that copy the new paths.
	 * The previous path should be deleted only if all of those copies succeed.
	 *
	 * @return the copy items, empty if this item does not depend on a copy
	 */
	default Collection<PublishItemTO> getCopyDependencies() {
		PublishItemTO copyDependency = getCopyDependency();
		return copyDependency == null ? List.of() : List.of(copyDependency);
	}
}
