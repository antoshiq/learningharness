ALTER TABLE `semesters` ADD `pace` text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE `topics` ADD `pace` text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE `topics` ADD `preset` text;--> statement-breakpoint
ALTER TABLE `topics` ADD `deadline_at` integer;