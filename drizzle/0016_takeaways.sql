CREATE TABLE `takeaways` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`topic_id` integer NOT NULL,
	`session_id` integer,
	`node_key` text,
	`text` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `takeaways_topic` ON `takeaways` (`topic_id`);
