# Picture projection

The full reference for the `projection` field; the [README](../README.md#a-picture-that-is-not-a-flat-360) has the short version.

The `projection` field at the end of the link says how the picture is laid out:

| Picture | `projection` |
|---|---|
| Full sphere, 2:1 | `360-2d`, or leave the field out |
| Full sphere in 3D, left eye on top and right eye below, square | `360-3d` |
| Half sphere, one square picture | `180-2d` |
| Half sphere in 3D, left and right eye side by side | `180-3d` |

The spellings `360` and `180` from v1.4.0 are still accepted and mean the same as `360-2d` and `180-2d`, so a link saved with them keeps working.

The field is written the same way on both routes: behind a comma and without spaces, at the end of the SRT `streamid` (`srt://<box>:8891?streamid=owner,projection=180-3d&passphrase=…`) or at the end of the RTMP Stream Key (`<any-name>?token=<RTMP_OWNER_KEY>,projection=180-3d`). A guest adds it after their own name: `streamid=<any-name>,projection=180-2d` on SRT, Stream Key `<any-name>,projection=180-2d` on RTMP. Because a comma ends the key, `RTMP_OWNER_KEY` itself must not contain one (rtmp-ingest warns at start if it does). The field may also be spelled `user_projection`, the prefix [Haivision's SRT access-control guidelines](https://github.com/Haivision/srt/blob/master/docs/features/access-control.md) recommend for custom keys.

The player page states what it is showing and why, for example "half sphere, left and right eye side by side, as declared by the sender". A viewer can override it on their own page with `?projection=` in the page address ([player URL flags](ENDPOINTS.md#player-url-flags)).

In 3D, a headset shows each eye its own picture, and a flat screen shows the left eye's. A test clip for each value, with a 16-channel sound that follows a ring through the picture, and how large a 3D frame browsers played without dropping frames, are in [docs/PROJECTION-TEST-CLIPS.md](PROJECTION-TEST-CLIPS.md).

A stream is refused when its `projection` is not one of the values above. On SRT a stream is also refused when the picture's shape contradicts the value: a square picture declared as `360-2d` or `180-3d`, or a picture twice as wide as it is high declared as `360-3d` or `180-2d`. The sender sees only a dropped connection, so the reason is shown on the player page for ten minutes, the same way as for a wrong audio layout.

The field travels beside the stream, not inside it. Two formats could carry it in the file: [Google's Spherical Video V2](https://github.com/google/spatial-media/blob/master/docs/spherical-video-v2-rfc.md), with the `st3d` (eye layout) and `sv3d` (projection) boxes in an MP4 sample entry and a `Projection` element in WebM, and MPEG's OMAF, [ISO/IEC 23090-2](https://www.iso.org/standard/84636.html) (not consulted). Neither the contribution nor the DASH output writes either today.
