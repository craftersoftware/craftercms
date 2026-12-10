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
        Publish-related permissions are site-wide (publish_cancel, publish_request, publish_review,
        publish_get_queue), so they always live on the '.*' rule of the role.
        The '*' role applies to every user that has a role in the site, so:
          - publish_get_queue is not added to it (every other role gets its own)
          - a permission that '*' already grants on '.*' is not repeated in the '.*' rule of the other roles
     -->
    <xsl:variable name="wildcard-permissions" as="xs:string*"
                  select="/permissions/role[@name='*']/rule[@regex='.*']/allowed-permissions/permission/normalize-space(.)"/>

    <!-- Role name as Studio matches it (role names are not case-sensitive) -->
    <xsl:function name="local:role-name" as="xs:string">
        <xsl:param name="role" as="element()"/>
        <xsl:sequence select="lower-case(normalize-space($role/@name))"/>
    </xsl:function>

    <!-- True when the permission is already granted by the '*' role (and the role is not '*' itself) -->
    <xsl:function name="local:granted-by-wildcard" as="xs:boolean">
        <xsl:param name="role" as="element()"/>
        <xsl:param name="permission" as="xs:string"/>
        <xsl:sequence select="not($role/@name = '*') and $permission = $wildcard-permissions"/>
    </xsl:function>

    <!-- copy all elements -->
    <xsl:template match="node() | @*">
        <xsl:copy>
            <xsl:copy-of select="@*"/>
            <xsl:apply-templates select="node()"/>
        </xsl:copy>
    </xsl:template>

    <!--
        Permissions to add to the '.*' rule of a role:
        - publish_cancel for roles that could write content or had cancel_publish on a rule other than '.*'
          (never for the reviewer role: reviewers review, they do not cancel packages)
        - publish_request / publish_review according to the role
        - publish_get_queue for every role but '*'
        $existing has the permissions already on the '.*' rule (before they are renamed)
     -->
    <xsl:template name="add-publish-permissions">
        <xsl:param name="role" as="element(role)"/>
        <xsl:param name="existing" as="xs:string*"/>
        <xsl:variable name="name" select="local:role-name($role)"/>
        <xsl:variable name="all" as="xs:string*" select="$role/rule/allowed-permissions/permission/normalize-space(.)"/>
        <xsl:variable name="outside-wildcard" as="xs:string*"
                      select="$role/rule[not(@regex='.*')]/allowed-permissions/permission/normalize-space(.)"/>
        <xsl:variable name="known-role" select="$name = ('author', 'publisher', 'reviewer', 'admin', 'developer')"/>
        <xsl:variable name="wanted" as="xs:string*" select="(
            if ($name != 'reviewer' and ('content_write' = $all or 'cancel_publish' = $outside-wildcard))
                then 'publish_cancel' else (),
            if ($name = ('author', 'publisher', 'admin', 'developer')) then 'publish_request' else (),
            if ($name = ('publisher', 'reviewer', 'admin')) then 'publish_review' else (),
            if (not($known-role) and 'publish' = $all) then ('publish_request', 'publish_review') else (),
            if ($name != '*') then 'publish_get_queue' else ())"/>
        <xsl:for-each select="distinct-values($wanted)">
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

    <!-- Roles without a '.*' rule get one, with the same permissions a '.*' rule would get -->
    <xsl:template match="/permissions/role[not(rule[@regex='.*'])]">
        <xsl:variable name="added" as="element(permission)*">
            <xsl:call-template name="add-publish-permissions">
                <xsl:with-param name="role" select="."/>
                <xsl:with-param name="existing" select="()"/>
            </xsl:call-template>
        </xsl:variable>
        <xsl:copy>
            <xsl:copy-of select="@*"/>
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

    <!-- Add the site-wide publish permissions to the '.*' rule -->
    <xsl:template match="/permissions/role/rule[@regex='.*']/allowed-permissions">
        <xsl:copy>
            <xsl:copy-of select="@*"/>
            <xsl:apply-templates/>
            <xsl:call-template name="add-publish-permissions">
                <xsl:with-param name="role" select="ancestor::role[1]"/>
                <xsl:with-param name="existing" select="permission/normalize-space(.)"/>
            </xsl:call-template>
        </xsl:copy>
    </xsl:template>

    <!--
        Permission renames
        Remove publish_by_commits
        Drop publish-related permissions from rules other than '.*' (they are site-wide)
        Drop old unused permissions
        Drop permissions already granted by the '*' role
     -->
    <xsl:template match="permissions/role/rule/allowed-permissions/permission">
        <xsl:variable name="role" select="ancestor::role[1]"/>
        <xsl:variable name="wildcard-rule" select="ancestor::rule[1]/@regex = '.*'"/>
        <xsl:variable name="result" as="xs:string?">
            <xsl:choose>
                <xsl:when test="normalize-space(.) = 'cancel_publish'">
                    <xsl:if test="local:role-name($role) != 'reviewer' and $wildcard-rule">publish_cancel</xsl:if>
                </xsl:when>
                <xsl:when test="normalize-space(.) = 'get_publishing_queue'">
                    <xsl:if test="$wildcard-rule">publish_get_queue</xsl:if>
                </xsl:when>
                <xsl:when test="normalize-space(.) = ('publish', 'publish_by_commits', 'publish_clear_lock', 'rebuild_database')">
                    <!-- Remove -->
                </xsl:when>
                <xsl:otherwise>
                    <xsl:sequence select="normalize-space(.)"/>
                </xsl:otherwise>
            </xsl:choose>
        </xsl:variable>
        <xsl:choose>
            <xsl:when test="empty($result)"/>
            <xsl:when test="$wildcard-rule and local:granted-by-wildcard($role, $result)"/>
            <xsl:when test="$result = normalize-space(.)">
                <xsl:copy>
                    <xsl:copy-of select="@*"/>
                    <xsl:apply-templates/>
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
