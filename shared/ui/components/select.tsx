import { Select as Primitive } from 'radix-ui'
import { Check, ChevronDown } from 'lucide-react'
import type { ComponentProps } from 'react'

type Props = ComponentProps<typeof Primitive.Root> & {
  label: string
  id?: string
  choices: readonly (readonly [string, string])[]
}

// The same themed listbox for setup forms, camera switching and replays.
// The simulator's older DOM-driven controls use the shadcn NativeSelect.
export function Select({ choices, label, id, ...props }: Props) {
  return (
    <Primitive.Root {...props}>
      <Primitive.Trigger data-slot="select-trigger" id={id} aria-label={label}>
        <Primitive.Value />
        <Primitive.Icon asChild>
          <ChevronDown size={15} />
        </Primitive.Icon>
      </Primitive.Trigger>
      <Primitive.Portal>
        <Primitive.Content
          data-slot="select-content"
          position="popper"
          sideOffset={5}
          collisionPadding={10}
        >
          <Primitive.Viewport>
            {choices.map(([value, text]) => (
              <Primitive.Item data-slot="select-item" key={value} value={value}>
                <Primitive.ItemText>{text}</Primitive.ItemText>
                <Primitive.ItemIndicator>
                  <Check size={15} />
                </Primitive.ItemIndicator>
              </Primitive.Item>
            ))}
          </Primitive.Viewport>
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  )
}
