import { cn } from '@/lib/utils';
import {
  Children,
  InputHTMLAttributes,
  cloneElement,
  forwardRef,
  isValidElement,
  useId,
  useState,
} from 'react';
import { Eye, EyeOff } from 'lucide-react';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input ref={ref} className={cn('input', className)} {...props} />
  )
);
Input.displayName = 'Input';

/** Input password dengan tombol lihat/sembunyikan (target sentuh 44px, U-2). */
export const PasswordInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => {
    const [show, setShow] = useState(false);
    return (
      <div className="relative">
        <input
          ref={ref}
          type={show ? 'text' : 'password'}
          className={cn('input pr-12', className)}
          {...props}
        />
        <button
          type="button"
          aria-label={show ? 'Sembunyikan password' : 'Lihat password'}
          aria-pressed={show}
          onClick={() => setShow((v) => !v)}
          className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-muted transition-colors hover:text-ink"
        >
          {show ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
        </button>
      </div>
    );
  }
);
PasswordInput.displayName = 'PasswordInput';

export function FieldError({ message, id }: { message?: string; id?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="mt-1 text-[12.5px] text-danger font-medium">
      {message}
    </p>
  );
}

/**
 * Field berlabel (U-4 Fase 5 audit UI/UX): label terhubung ke input
 * lewat htmlFor/id, pesan error terhubung lewat aria-describedby dan
 * aria-invalid. Id dibuat otomatis (useId) bila anak belum punya id;
 * anak yang bukan elemen form tunggal (mis. div pembungkus) dibiarkan
 * apa adanya agar tidak menempelkan id ke elemen yang salah — untuk
 * kasus itu pemanggil dapat memberi htmlFor eksplisit.
 */
export function Field({
  label,
  error,
  children,
  optional,
  htmlFor,
}: {
  label: string;
  error?: string;
  optional?: boolean;
  children: React.ReactNode;
  htmlFor?: string;
}) {
  const autoId = useId();
  const errorId = `${autoId}-error`;

  let control: React.ReactNode = children;
  let controlId = htmlFor;
  let only: React.ReactNode = null;
  try {
    only = Children.count(children) === 1 ? Children.only(children) : null;
  } catch {
    only = null;
  }
  if (isValidElement(only)) {
    const t = only.type as unknown;
    const isFormControl =
      t === 'input' || t === 'select' || t === 'textarea' || t === Input || t === PasswordInput;
    if (isFormControl) {
      const childProps = only.props as Record<string, unknown>;
      controlId = htmlFor ?? (childProps.id as string | undefined) ?? autoId;
      control = cloneElement(only as React.ReactElement<Record<string, unknown>>, {
        id: controlId,
        'aria-invalid': error ? true : childProps['aria-invalid'],
        'aria-describedby':
          [childProps['aria-describedby'], error ? errorId : null].filter(Boolean).join(' ') ||
          undefined,
      });
    }
  }

  return (
    <div>
      <label className="label" htmlFor={controlId}>
        {label} {optional && <span className="text-muted font-normal">(opsional)</span>}
      </label>
      {control}
      <FieldError message={error} id={errorId} />
    </div>
  );
}
