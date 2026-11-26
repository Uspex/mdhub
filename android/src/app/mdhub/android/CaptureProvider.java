package app.mdhub.android;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

/**
 * Camera photo for the "Image" button: the camera writes the photo into the app cache at
 * content://app.mdhub.android.capture/photo-<time>.jpg, and WebView reads it from there and hands it to MDhub.
 * No AndroidX (FileProvider) — twenty lines of our own instead. The provider is closed to other apps (exported=false);
 * the camera gets access to a single photo through a one-time permission from the Intent.
 */
public class CaptureProvider extends ContentProvider {
    static final String AUTHORITY = "app.mdhub.android.capture";

    /** A new URI for a photo; old photos (older than a day) are deleted. */
    static Uri newUri(Context c) {
        File dir = new File(c.getCacheDir(), "capture");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) if (System.currentTimeMillis() - f.lastModified() > 86_400_000L) //noinspection ResultOfMethodCallIgnored
            f.delete();
        return Uri.parse("content://" + AUTHORITY + "/photo-" + System.currentTimeMillis() + ".jpg");
    }

    static File fileOf(Context c, Uri uri) {
        String name = uri.getLastPathSegment();
        if (name == null || !name.matches("photo-\\d+\\.jpg")) return new File(c.getCacheDir(), "capture/none");
        return new File(new File(c.getCacheDir(), "capture"), name);
    }

    @Override
    public boolean onCreate() { return true; }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File f = fileOf(getContext(), uri);
        //noinspection ResultOfMethodCallIgnored
        f.getParentFile().mkdirs();
        return ParcelFileDescriptor.open(f, ParcelFileDescriptor.parseMode(mode));
    }

    @Override
    public String getType(Uri uri) { return "image/jpeg"; }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] args, String sort) {
        File f = fileOf(getContext(), uri);
        MatrixCursor c = new MatrixCursor(new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE});
        c.addRow(new Object[]{f.getName(), f.length()});
        return c;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) { return null; }

    @Override
    public int delete(Uri uri, String selection, String[] args) { return 0; }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] args) { return 0; }
}
