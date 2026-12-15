<?xml version="1.0" encoding="UTF-8"?>
<!--
  ~ Copyright (C) 2007-2025 Crafter Software Corporation. All Rights Reserved.
  ~
  ~ This program is free software: you can redistribute it and/or modify
  ~ it under the terms of the GNU General Public License version 3 as published by
  ~ the Free Software Foundation.
  ~
  ~ This program is distributed in the hope that it will be useful,
  ~ but WITHOUT ANY WARRANTY; without even the implied warranty of
  ~ MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
  ~ GNU General Public License for more details.
  ~
  ~ You should have received a copy of the GNU General Public License
  ~ along with this program.  If not, see <http://www.gnu.org/licenses/>.
  -->
<xsl:stylesheet xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
                xmlns:xs="http://www.w3.org/2001/XMLSchema"
                xmlns:local="urn:craftercms:upgrade:permission-mappings"
                exclude-result-prefixes="xs local"
                version="2.0">

    <!-- to keep the right formatting -->
    <xsl:output method="xml" indent="yes"/>
    <xsl:strip-space elements="*"/>

    <!--
        Studio treats the rules with regex '.*' or '/.*' as site-wide rules.
        Publish-related permissions are site-wide (publish_cancel, publish_request, publish_review,
        publish_get_queue), so they always live on a site-wide rule of the role.
        The '*' role applies to every user that has a role in the site, so:
          - publish_get_queue is not added to it (every other role gets its own)
          - a permission that '*' grants on a site-wide rule after the upgrade is not repeated in the site-wide rules
            of the other roles, except the publish permissions: every role keeps its own
     -->
    <xsl:variable name="site-wide-regexes" as="xs:string*" select="('.*', '/.*')"/>

    <xsl:variable name="publish-permissions" as="xs:string*"
                  select="('publish_cancel', 'publish_request', 'publish_review', 'publish_get_queue')"/>

    <!-- Site-wide permissions of the '*' role after the upgrade (renamed, plus the publish permissions it gets) -->
    <xsl:variable name="wildcard-permissions" as="xs:string*"
                  select="for $role in /permissions/role[@name='*'] return distinct-values((
                      for $permission in $role/rule[@regex = $site-wide-regexes]/allowed-permissions/permission
                          return local:upgraded-permission($role, local:permission-name($permission), true()),
                      local:publish-permissions($role)))"/>

    <!--
        Name of a permission after the upgrade, or nothing when it is removed:
        - cancel_publish and get_publishing_queue are renamed on site-wide rules (never publish_cancel for the
          reviewer role) and removed from the other rules
        - old unused permissions are removed
     -->
    <xsl:function name="local:upgraded-permission" as="xs:string?">
        <xsl:param name="role" as="element()"/>
        <xsl:param name="permission" as="xs:string"/>
        <xsl:param name="site-wide-rule" as="xs:boolean"/>
        <xsl:sequence select="
            if ($permission = 'cancel_publish')
                then (if (local:role-name($role) != 'reviewer' and $site-wide-rule) then 'publish_cancel' else ())
            else if ($permission = 'get_publishing_queue')
                then (if ($site-wide-rule) then 'publish_get_queue' else ())
            else if ($permission = ('publish', 'publish_by_commits', 'publish_clear_lock', 'rebuild_database'))
                then ()
            else $permission"/>
    </xsl:function>

    <!--
        Publish permissions a role gets on its site-wide rule:
        - publish_cancel for roles that could write content or had cancel_publish on a rule that is not site-wide
          (never for the reviewer role: reviewers review, they do not cancel packages)
        - publish_request / publish_review according to the role name, and both for any role (built-in or custom)
          that had publish on a site-wide rule; publish on a rule that is not site-wide does not count (the role gets a
          comment about what it does not get, see the 'publish-not-carried-comment' template)
        - publish_get_queue for every role but '*'
     -->
    <xsl:function name="local:publish-permissions" as="xs:string*">
        <xsl:param name="role" as="element()"/>
        <xsl:variable name="name" select="local:role-name($role)"/>
        <xsl:variable name="all" as="xs:string*" select="$role/rule/allowed-permissions/permission/local:permission-name(.)"/>
        <xsl:variable name="site-wide" as="xs:string*"
                      select="$role/rule[@regex = $site-wide-regexes]/allowed-permissions/permission/local:permission-name(.)"/>
        <xsl:variable name="outside-site-wide" as="xs:string*"
                      select="$role/rule[not(@regex = $site-wide-regexes)]/allowed-permissions/permission/local:permission-name(.)"/>
        <xsl:sequence select="distinct-values((
            if ($name != 'reviewer' and ('content_write' = $all or 'cancel_publish' = $outside-site-wide))
                then 'publish_cancel' else (),
            if ($name = ('author', 'publisher', 'admin', 'developer')) then 'publish_request' else (),
            if ($name = ('publisher', 'reviewer', 'admin')) then 'publish_review' else (),
            if ('publish' = $site-wide) then ('publish_request', 'publish_review') else (),
            if (not($role/@name = '*')) then 'publish_get_queue' else ()))"/>
    </xsl:function>

    <!--
        True for a role that had publish only on rules that are not site-wide and does not get publish_review.
        Built-in roles can still get publish_request by name, but they lose the ability to approve and publish
        directly. Roles that never had publish, had it on a site-wide rule or get publish_review are not marked.
     -->
    <xsl:function name="local:publish-not-carried" as="xs:boolean">
        <xsl:param name="role" as="element()"/>
        <xsl:variable name="site-wide" as="xs:string*"
                      select="$role/rule[@regex = $site-wide-regexes]/allowed-permissions/permission/local:permission-name(.)"/>
        <xsl:variable name="outside-site-wide" as="xs:string*"
                      select="$role/rule[not(@regex = $site-wide-regexes)]/allowed-permissions/permission/local:permission-name(.)"/>
        <xsl:sequence select="'publish' = $outside-site-wide and not('publish' = $site-wide)
                              and not('publish_review' = local:publish-permissions($role))"/>
    </xsl:function>

    <!--
        Permission name to compare and write: trimmed (Studio does not trim permission names) and lower-cased
        (Studio lower-cases permission names when it loads them).
     -->
    <xsl:function name="local:permission-name" as="xs:string">
        <xsl:param name="permission" as="item()"/>
        <xsl:sequence select="lower-case(normalize-space($permission))"/>
    </xsl:function>

    <!--
        Role name to compare: lower-cased, since Studio matches role names case-insensitively.
        Surrounding spaces are also ignored here (Studio does not trim role names).
     -->
    <xsl:function name="local:role-name" as="xs:string">
        <xsl:param name="role" as="element()"/>
        <xsl:sequence select="lower-case(normalize-space($role/@name))"/>
    </xsl:function>

    <!--
        True when the permission is already granted by the '*' role (and the role is not '*' itself).
        Publish permissions are never considered granted by '*', roles keep their own.
     -->
    <xsl:function name="local:granted-by-wildcard" as="xs:boolean">
        <xsl:param name="role" as="element()"/>
        <xsl:param name="permission" as="xs:string"/>
        <xsl:sequence select="not($role/@name = '*') and not($permission = $publish-permissions)
                              and $permission = $wildcard-permissions"/>
    </xsl:function>

    <!-- copy all elements -->
    <xsl:template match="node() | @*">
        <xsl:copy>
            <xsl:copy-of select="@*"/>
            <xsl:apply-templates select="node()"/>
        </xsl:copy>
    </xsl:template>

    <!--
        Adds the publish permissions of a role that are missing from its site-wide rules
        $existing has the permissions already on the site-wide rules of the role (before they are renamed)
     -->
    <xsl:template name="add-publish-permissions">
        <xsl:param name="role" as="element(role)"/>
        <xsl:param name="existing" as="xs:string*"/>
        <xsl:for-each select="local:publish-permissions($role)">
            <xsl:variable name="permission" select="."/>
            <xsl:variable name="present" select="
                if ($permission = 'publish_cancel') then ('cancel_publish', 'publish_cancel')
                else if ($permission = 'publish_get_queue') then ('get_publishing_queue', 'publish_get_queue')
                else $permission"/>
            <xsl:if test="not($existing = $present) and not(local:granted-by-wildcard($role, $permission))">
                <xsl:element name="permission">
                    <xsl:value-of select="$permission"/>
                </xsl:element>
            </xsl:if>
        </xsl:for-each>
    </xsl:template>

    <!--
        Comment for a role that had publish only on rules that are not site-wide: the 5.0 publish permissions are
        site-wide, so the ones the role does not get by name are not granted, and the comment names only those.
        The permission is already removed from the output, so this does not repeat when the upgrade runs again.
     -->
    <xsl:template name="publish-not-carried-comment">
        <xsl:param name="role" as="element(role)"/>
        <xsl:if test="local:publish-not-carried($role)">
            <xsl:comment>
                <xsl:choose>
                    <xsl:when test="'publish_request' = local:publish-permissions($role)">
                        <xsl:text> 5.0 upgrade: publish_review was not granted because publish was only on path-limited rules. In 5.0 it is site-wide; grant it on the .* rule to allow this role to approve and publish directly. </xsl:text>
                    </xsl:when>
                    <xsl:otherwise>
                        <xsl:text> 5.0 upgrade: publish_request and publish_review were not granted because publish was only on path-limited rules. In 5.0 they are site-wide; grant them on the .* rule to allow this role to publish. </xsl:text>
                    </xsl:otherwise>
                </xsl:choose>
            </xsl:comment>
        </xsl:if>
    </xsl:template>

    <!-- Roles with a site-wide rule: copied as they are, with the comment about publish that was not carried over -->
    <xsl:template match="/permissions/role[rule[@regex = $site-wide-regexes]]">
        <xsl:copy>
            <xsl:copy-of select="@*"/>
            <xsl:call-template name="publish-not-carried-comment">
                <xsl:with-param name="role" select="."/>
            </xsl:call-template>
            <xsl:apply-templates/>
        </xsl:copy>
    </xsl:template>

    <!-- Roles without a site-wide rule get a '.*' rule, with the same permissions a site-wide rule would get -->
    <xsl:template match="/permissions/role[not(rule[@regex = $site-wide-regexes])]">
        <xsl:variable name="added" as="element(permission)*">
            <xsl:call-template name="add-publish-permissions">
                <xsl:with-param name="role" select="."/>
                <xsl:with-param name="existing" select="()"/>
            </xsl:call-template>
        </xsl:variable>
        <xsl:copy>
            <xsl:copy-of select="@*"/>
            <xsl:call-template name="publish-not-carried-comment">
                <xsl:with-param name="role" select="."/>
            </xsl:call-template>
            <xsl:apply-templates/>
            <xsl:if test="exists($added)">
                <xsl:element name="rule">
                    <xsl:attribute name="regex">
                        <xsl:text>.*</xsl:text>
                    </xsl:attribute>
                    <xsl:element name="allowed-permissions">
                        <xsl:sequence select="$added"/>
                    </xsl:element>
                </xsl:element>
            </xsl:if>
        </xsl:copy>
    </xsl:template>

    <!-- Add the site-wide publish permissions to the first site-wide rule of the role -->
    <xsl:template match="/permissions/role/rule[@regex = $site-wide-regexes]/allowed-permissions">
        <xsl:variable name="role" select="ancestor::role[1]"/>
        <xsl:copy>
            <xsl:copy-of select="@*"/>
            <xsl:apply-templates/>
            <xsl:if test="ancestor::rule[1] is ($role/rule[@regex = $site-wide-regexes])[1]">
                <xsl:call-template name="add-publish-permissions">
                    <xsl:with-param name="role" select="$role"/>
                    <xsl:with-param name="existing"
                                    select="$role/rule[@regex = $site-wide-regexes]/allowed-permissions/permission/local:permission-name(.)"/>
                </xsl:call-template>
            </xsl:if>
        </xsl:copy>
    </xsl:template>

    <!--
        Permission renames
        Remove publish_by_commits
        Drop publish-related permissions from rules that are not site-wide
        Drop old unused permissions
        Drop permissions already granted by the '*' role
     -->
    <xsl:template match="permissions/role/rule/allowed-permissions/permission">
        <xsl:variable name="role" select="ancestor::role[1]"/>
        <xsl:variable name="wildcard-rule" select="ancestor::rule[1]/@regex = $site-wide-regexes"/>
        <xsl:variable name="result" as="xs:string?"
                      select="local:upgraded-permission($role, local:permission-name(.), $wildcard-rule)"/>
        <xsl:choose>
            <xsl:when test="empty($result)"/>
            <xsl:when test="$wildcard-rule and local:granted-by-wildcard($role, $result)"/>
            <xsl:when test="$result = local:permission-name(.)">
                <!-- Write the normalized name: Studio lower-cases permission names but does not trim them -->
                <xsl:copy>
                    <xsl:copy-of select="@*"/>
                    <xsl:value-of select="$result"/>
                </xsl:copy>
            </xsl:when>
            <xsl:otherwise>
                <xsl:element name="permission">
                    <xsl:value-of select="$result"/>
                </xsl:element>
            </xsl:otherwise>
        </xsl:choose>
    </xsl:template>
</xsl:stylesheet>
