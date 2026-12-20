import { useEffect, useRef, useState } from 'react';
import { Icon, IconName } from './Icon';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from './kit';

export interface CommandAction {
  id: string;
  label: string;
  hint?: string;
  icon?: IconName;
  run: () => void;
}

export function CommandPalette({
  open,
  onClose,
  actions,
}: {
  open: boolean;
  onClose: () => void;
  actions: CommandAction[];
}) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    const id = window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => window.clearTimeout(id);
  }, [open]);

  if (!open) return null;

  const runAction = (action: CommandAction | undefined) => {
    if (!action) return;
    onClose();
    action.run();
  };

  return (
    <div
      className="palette-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <Command label="Command palette" className="sw-command">
        <CommandInput
          ref={inputRef}
          value={query}
          onValueChange={setQuery}
          placeholder="Type a command… (theme, mode, export, harmony)"
          aria-label="Search commands"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              onClose();
            }
          }}
        />
        <CommandList>
          <CommandEmpty>No commands match “{query}”.</CommandEmpty>
          <CommandGroup heading="Studio commands">
            {actions.map((action) => (
              <CommandItem
                key={action.id}
                value={`${action.label} ${action.hint ?? ''}`}
                onSelect={() => runAction(action)}
              >
                {action.icon ? <Icon name={action.icon} size={14} /> : null}
                <span>{action.label}</span>
                {action.hint ? <CommandShortcut>{action.hint}</CommandShortcut> : null}
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </Command>
    </div>
  );
}
