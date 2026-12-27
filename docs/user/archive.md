# Archive

Archiving removes a thread from active thread lists without deleting its conversation history. You can browse archived threads, restore them with **Unarchive**, or permanently remove them with **Delete**.

Archiving a parent thread also archives its side chats when they can be archived. Restoring the parent brings back the side chats archived with it. Deleting the parent permanently removes its side chats.

Settling is different from archiving. A settled thread remains live in the thread list's **Settled** section and can return to the active list when you un-settle it or new work begins. Archiving removes the thread from the live thread list and moves it to Archive instead.

To open the archive:

- In the web or desktop app, open **Settings** → **Archive**.
- In the mobile app, open **Settings** → **Archive**.

On web and desktop, searching Settings for **Archived threads** also opens Archive and focuses the archive search field.

## Find an Archived Thread

Archived threads are grouped by project. Project groups start collapsed so large archives remain easy to scan. Expand a project to see each thread's relative **Archived** and **Created** times.

On web and desktop, global scope includes every configured environment, including environments that currently have no active projects but still contain archived threads. On web and desktop, choosing an environment, project, or checkout in Settings narrows Archive contents, search, and project actions. Select **All environments** and **All projects** to return to global scope.

On web and desktop, project headings identify their environment when more than one is configured. A single remote environment is also labeled, while a single primary environment remains implicit. Mobile shows enabled, connected environments with pinned environments first. You can filter the archive to one environment.

Use search to filter thread titles across projects in the current scope. Search ignores case and Latin accents and supports multiple words. It shows titles that contain any search term, prioritizes exact phrase matches, then titles matching every term, and opens matching project groups while the search is active.

The default order is newest archived thread first. On web and desktop, select **Archived** or **Created** in an expanded project heading to change the sort field or reverse its direction. On mobile, use the header options to choose the environment and sort order.

## Restore or Delete a Thread

On web and desktop, use **Unarchive** or **Delete** on the thread row or in its context menu.

On mobile, swipe a thread row or open its long-press menu.

Restoring or deleting threads requires the `orchestration:operate` permission for their environment. Read-only connections can still browse, search, and sort the archive.

- **Unarchive** returns the thread to its place in the live thread list. A settled or pinned thread returns to that section, and a snoozed thread returns to Snoozed only if its snooze has not yet ended. Archiving can interrupt a turn that is starting or running in the thread or in a side chat archived with it. Unarchive does not restart interrupted turns.
- **Delete** permanently removes the thread. Deleted threads cannot be restored.

Web and desktop deletion follows the **Confirm thread deletion** setting. If the thread is the last one using a worktree, you may also be asked whether to delete the worktree. Mobile deletion always uses its guarded confirmation flow.

Archive controls are temporarily disabled for threads already being changed, including side chats affected by a pending parent action. Archive confirmations explain when a parent action can affect its side chats.

## Act on a Project

Open a project heading's actions menu to **Unarchive all** or **Delete all** archived threads in that project.

When search is active, these actions become **Unarchive matching** and **Delete matching**. They target the visible matches, and actions on a matching parent still affect its side chats as described above. Clear the search before using a project action if you want it to apply to the whole project.

Bulk unarchive always asks for confirmation. Bulk delete follows the web or desktop deletion setting and remains explicitly guarded on mobile. If only part of a bulk operation succeeds, T3 Code reports the completed, failed, and skipped work without claiming that every thread failed.
