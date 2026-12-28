import gi, sys
gi.require_version('Gtk', '3.0')
from gi.repository import Gtk
out = sys.argv[1] if len(sys.argv) > 1 else '/tmp/app-text.txt'
w = Gtk.Window(title='Forge Lab Notes')
w.set_default_size(420, 160)
box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6)
label = Gtk.Label(label='Type here:')
entry = Gtk.Entry()
entry.set_name('notes-entry')
btn = Gtk.Button(label='Save')
status = Gtk.Label(label='not saved')
def save(_):
    open(out, 'w').write(entry.get_text()); status.set_text('saved: ' + entry.get_text())
btn.connect('clicked', save)
entry.connect('changed', lambda e: open(out + '.live', 'w').write(e.get_text()))
for c in (label, entry, btn, status): box.pack_start(c, False, False, 0)
w.add(box); w.connect('destroy', Gtk.main_quit); w.show_all(); entry.grab_focus(); Gtk.main()
