# Calendar and schedule synchronization

The read-only production check on 30 November found the reported cleaner's approved 2, 3 and 6 December shifts in both the schedule records and the calendar API response, 08:00–18:00. No schedule or customer records were changed. The database checks did not establish why the reported screen showed a day off.

This change prevents an older period's snapshot from being displayed under a newly selected period while its request is pending or has failed. Calendar views refresh after data revisions, after returning to the app/window and when selecting a date. Responses from older requests still cannot overwrite a newer period. Both native and HTML readers accept date-only or serialized work dates without changing the civil day.

The separate Work schedules navigation item is removed. Previous links and notification targets resolve to Calendar. The native calendar retains request approval/history, alongside the calendar; the web calendar keeps its existing approval queue and approved design.

Checks include a sparse Monday–Sunday week across November/December with work on Wednesday, Thursday and Sunday, revision-driven refresh, loading another week without showing old shifts, and responsive browser interaction through the real Flutter/API bridge with mocked business responses. Tests do not change production business records.
