/**
 * One plain line per MCP tool, for the person deciding what an app may do.
 * The descriptions in `lib/domain/mcp/server.ts` are instructions to the AI and
 * read badly here. `mcp:surface:check` fails if a registered tool has no line,
 * or one too long for the space the form reserves.
 */
export const MCP_TOOL_NOTES: Readonly<Record<string, string>> = {
  // Read
  garden_search: "Finds notes, folders, databases and files by title or content.",
  garden_read: "Opens one note, database, folder or file and reads what is in it.",
  garden_list_tree: "Lists folders and what is in them, up to three levels at a time.",
  garden_query_rows: "Reads database rows, with filters, search or a saved view.",
  garden_open: "Opens an item in your garden window when you ask to see it.",
  garden_review_flashcards: "Quizzes you on your due flashcards, in the chat or on a card.",
  garden_grade_flashcard: "Records the rating you give a card, which reschedules it.",
  garden_item_status: "Lets a note card in the chat show if its item still exists.",
  garden_workspaces: "Lists your workspaces and what each is for, except hidden ones.",
  garden_find_clutter: "Looks for stale tabs, stray notes, duplicates and empty folders. Changes nothing.",
  garden_demo_files: "Lists a Live Demo's files, status and address.",
  garden_demo_read: "Reads one file of a Live Demo.",
  garden_demo_search: "Finds text across a Live Demo's files.",
  garden_demo_render: "Takes a screenshot of a demo's draft and reports page errors.",
  garden_demo_check: "Checks a demo's draft for missing files and broken links.",
  garden_dependency_status: "Checks whether an npm package is trusted for Live Demos.",
  garden_n8n_read: "Reads an n8n Flow's steps and settings.",
  garden_n8n_runs: "Shows a Flow's recent runs and their errors.",
  search: "The name ChatGPT connectors use for search.",
  // Site themes
  garden_theme_read: "Reads a published site's themes and what can be designed.",
  garden_theme_create: "Starts a new theme as a copy of another.",
  garden_theme_write: "Changes a theme's draft. Visitors don't see drafts.",
  garden_theme_image: "Adds a logo or background picture to a theme.",
  garden_theme_preview: "Shows the draft as a private link and screenshots.",
  garden_theme_publish: "Puts a previewed theme on your public site. You can undo it.",
  fetch: "The name ChatGPT connectors use for read.",
  // Chats
  garden_chats_search: "Finds past assistant chats by words, content or date.",
  garden_chat_read: "Reads the messages of one past chat.",
  // Files
  garden_write_note: "Creates a note, adds to one or replaces its text.",
  garden_revert_edit: "Undoes an AI edit from its card, if the note hasn't changed since.",
  garden_write_code: "Creates or overwrites a code file.",
  garden_upload_file: "Saves a file of up to 25 MB in one of your folders.",
  garden_create_folder: "Creates a folder, or finds the one already there.",
  garden_insert_block: "Adds a rich block, such as a card or an accordion, to a note.",
  garden_update_block: "Changes the settings of a block already in a note.",
  garden_update_ai_context: "Writes the description AI assistants read first about an item.",
  // Organize, trash, workspaces
  garden_review_stats: "Counts the flashcards you graded on a day or over a range. No card text.",
  garden_flashcard_decks: "Lists your flashcard decks and the fronts of the cards in one.",
  garden_organize_flashcards: "Moves cards or decks to another deck, after showing you the from and to.",
  garden_move_items: "Moves items into a folder you already have, or reorders them.",
  garden_rename_items: "Changes titles. The contents stay the same.",
  garden_trash_items: "Moves items to the trash after you confirm.",
  garden_restore_items: "Lists the trash and puts items back where they were.",
  garden_update_workspace: "Rewrites the line that says what a workspace is for.",
  // Databases
  garden_insert_rows: "Adds up to 25 rows at a time.",
  garden_update_rows: "Changes cells in up to 25 rows at a time, all or nothing.",
  garden_record_sitting: "Records the result of a charter run in its ledger.",
  garden_record_phase: "Saves progress during a charter run, so another chat can continue it.",
  garden_change_columns: "Adds, describes and reorders columns. It can't change a column's type.",
  garden_rename_columns: "Renames columns you asked to rename.",
  garden_delete_columns: "Deletes columns you asked to delete. You can restore them.",
  garden_delete_rows: "Deletes up to 25 rows at a time. You can undo it in the database.",
  // Live Demos
  garden_demo_create: "Starts a new website as a private draft.",
  garden_demo_edit: "Changes parts of one file in a demo.",
  garden_demo_write: "Creates or replaces a demo's text files.",
  garden_demo_delete: "Moves a demo's files to the trash.",
  garden_demo_publish: "Makes a demo public, takes it down or extends its expiry.",
  garden_demo_data: "Sets up and manages the databases inside a demo.",
  garden_demo_run: "Runs a command in a paid cloud workspace and saves the changed files.",
  garden_dependency_request: "Asks for an npm package to be trusted for demos.",
  // n8n, issues
  garden_n8n_create: "Creates a workflow in your n8n account, with starter steps.",
  garden_n8n_edit: "Changes a Flow's steps. An active Flow changes at once.",
  garden_report_issue: "Files a public bug report or feature request on GitHub.",
};
